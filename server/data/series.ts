import path from 'node:path';
import type { Dirent } from 'node:fs';
import fs from 'node:fs/promises';
import { createPromise, PromiseReject, PromiseResolve } from '@wang-yige/utils';
import type {
	Series as ISeries,
	SeriesImageFile,
	SeriesImagesStoreStruct,
	SeriesIndexItem,
	SeriesStoreStruct,
} from '~types/videos';
import { Status } from '~shared/http-status';
import { IMAGE_DIR_NAME, IMAGE_REFERENCE_PREFIX } from '~shared/library-dirs';
import { ApiError } from '~server/src/error';
import { NotFoundError } from '~server/src/error/notFound';
import { isDirectory, isFileExist } from '~server/src/utils/fs';
import { normalizeMergeGroups } from '~server/src/utils/merge-groups';
import { assertWritableDirectory, ensureHidden } from '~server/src/library/paths';
import { applyExplicitOrder } from '~shared/series-order';
import { Season } from './season';
import {
	mainSeasonSourceOf,
	pickSeriesDate,
	pickSeriesDescription,
	pickSeriesStatus,
	pickSeriesTypes,
	type MainSeasonSource,
} from './main-season';
import { holdMainSeason, releaseAllMainSeasons, releaseMainSeason } from './main-season-hold';
import { Episode } from './episode';
import { Entity, type FieldReaders, type ServerToPromise } from './entity';
import { LibraryRoot } from './library';
import { mapWithConcurrency } from '~server/src/utils/concurrency';

const SERVER = __APP_CONFIG__.server;

/**
 * 首次扫描的并发上限。
 *
 * 每个系列初始化都要读取数据文件、扫描图片目录，全串行时总耗时随系列数量线性增长；
 * 并发过高又会一次占用过多文件句柄，8 路在本地磁盘上是较稳的折中。
 */
const SERIES_SCAN_CONCURRENCY = 8;

type SeriesStore = SeriesStoreStruct;
type SeriesValue = Omit<ISeries, 'seasons'>;

/**
 * Series / Season / Episode 在更新属性时，没有去等待文件写入完成，因为数据记录在内存中完成，写文件是延迟操作，所以为了尽快完成数据更新，文件写入会放到后自动执行
 */
export class Series extends Entity<SeriesStore, SeriesValue> implements ServerToPromise<SeriesValue> {
	/**
	 * 视频系列缓存，key 为视频系列 id，value 为视频系列实例
	 */
	protected static cache: Map<string, Series> = new Map();
	// 首次扫描完成后，普通读取复用索引；文件系统变化由刷新接口主动对账。
	private static isIndexed = false;
	// 正在进行的全量扫描：并发首次请求（含同秒多端请求）共享同一次扫描，不能各自重扫全部根。
	private static scanning: Promise<Series[]> | null = null;

	/** 对外 DTO 字段，顺序与 `getValue()` 的键顺序一致 */
	private static readonly VALUE_FIELDS = [
		'id',
		'path',
		'name',
		'title',
		'images',
		'description',
		'date',
		'types',
		'mainSeasonId',
		'mergedIds',
		'mergedSeasonOrder',
		'mergedImageOrder',
		'status',
	] as const;

	/**
	 * 由主季投影的展示字段。
	 *
	 * 主季写了资料后只需要丢这几个缓存，不能整块 `invalidate()`（会重建季关系）。
	 */
	private static readonly PROFILE_FIELDS = ['title', 'description', 'date', 'types', 'status'] as const;

	public static async clearCache() {
		for (const [_key, series] of this.cache) {
			// 主季登记表持有系列实例：实例被丢弃前撤销，避免登记表长期留住旧对象
			releaseAllMainSeasons(series);
			// 循环移除系列目录下的其它缓存
			const seasons = await series.seasons;
			for (const season of seasons) {
				await Season.clearCache();
			}
		}
		this.cache.clear();
		this.isIndexed = false;
	}

	public static async deleteCache(id: string) {
		if (!this.cache.has(id)) {
			return;
		}
		const series = this.cache.get(id)!;
		// 主季登记表持有系列实例：实例被丢弃前撤销，否则登记表会留住旧对象
		releaseAllMainSeasons(series);
		// 循环移除系列目录下的其它缓存
		const seasons = await series.seasons;
		for (const season of seasons) {
			await Season.deleteCache(await season.id);
		}
		this.cache.delete(id);
		this.isIndexed = false;
	}

	/**
	 * 获取所有视频系列实例
	 *
	 * @param forceRefresh 是否重新扫描磁盘并对账缓存
	 */
	public static async getAllSeries(forceRefresh = false) {
		if (this.isIndexed && !forceRefresh) {
			return [...this.cache.values()];
		}
		if (this.scanning) {
			// 普通读取共享进行中的扫描；强制刷新等它结束后自己重扫一次，保证看到最新磁盘。
			// 共享 Promise 但每次调用返回数组副本，调用方修改结果不会影响其它等待者。
			if (!forceRefresh) {
				return [...(await this.scanning)];
			}
			await this.scanning.catch(() => void 0);
		}
		const task = this.scanAll();
		this.scanning = task;
		try {
			return await task;
		} finally {
			if (this.scanning === task) {
				this.scanning = null;
			}
		}
	}

	private static async scanAll() {
		const directories = await this.getDirectories();
		// 扫描路径只读已加载的库实例（`LibraryRoot.get` 未加载会直接抛错）：
		// 加载成功的根由启动流程与 `dir` 命令负责，这里不重复 loadAll——
		// 否则每次刷新都要重新解析全部库文件，异常还会在请求里变成 500。
		const result: Series[] = [];
		/**
		 * 配置里存在、但这次扫描拿不到的根：盘符离线、旧格式库登记后未能加载等。
		 *
		 * 这类根里的系列会从 result 里消失，而合并关系规范化只看得到 result——
		 * 直接跑会把指向它们的 `mergedIds` / `hostSeasonId` 当成悬空引用清掉（且立即落盘），
		 * 盘符恢复后合并关系已经永久丢失。因此只要有不可用根就跳过这一次规范化，
		 * 悬空值留给读取层兜底（`decodeImageOrder` 跳过未知前缀、`normalizeHostSeasonId` 回落）。
		 */
		const unavailableRoots: string[] = [];
		for (const directory of directories) {
			if (!LibraryRoot.isLoaded(directory)) {
				unavailableRoots.push(directory);
				continue;
			}
			if (!(await isFileExist(directory)) || !(await isDirectory(directory))) {
				unavailableRoots.push(directory);
				continue;
			}

			const temp = [] as Series[];

			// Dirent 可直接提供大多数目录项的类型，避免为每一个普通文件额外 stat 一次。
			// 系列初始化是多次文件系统调用的组合，串行会让首次扫描耗时随系列数量线性增长，
			// 因此按固定并发上限并行执行，结果顺序仍与目录顺序一致。
			const entries = (await fs.readdir(directory, { withFileTypes: true })).filter((entry) => {
				// 点开头的是内部数据（`.data`、`.trash` 等），不能变成系列；扫描规则与季保持一致。
				return !entry.name.startsWith('.') && (entry.isDirectory() || entry.isSymbolicLink());
			});
			const initialized = await mapWithConcurrency(entries, SERIES_SCAN_CONCURRENCY, async (entry) => {
				const entryPath = path.join(directory, entry.name);
				// 符号链接仍回退到 stat，以保持此前可扫描链接目录的兼容行为。
				if (entry.isSymbolicLink() && !(await isDirectory(entryPath))) {
					return null;
				}
				const series = new Series(directory, entry.name);
				await series.getPromise();
				return series;
			});
			for (const series of initialized) {
				if (series) {
					temp.push(series);
				}
			}

			// 从原配置数据中移除不存在的系列数据
			// 如果有新增的已经在 resolveSeriesConfig 中添加过了，这里只需要移除不存在的系列数据
			const library = LibraryRoot.get(directory);
			const currentSeries = await library.read();
			const ids = new Set(await Promise.all(temp.map((item) => item.id)));
			for (let i = currentSeries.length - 1; i >= 0; i--) {
				const series = currentSeries[i];
				if (!ids.has(series.id)) {
					currentSeries.splice(i, 1);
				}
			}
			// 根级扫描完成需要立即对账落盘：首次列表/刷新不应再额外等待 500ms 防抖。
			// 该根下的连续配置修改在本次扫描中已经合并，flush 只写一次。
			await library.flush();
			// 磁盘中已删除的目录不能继续由静态缓存返回。
			for (const [id, cached] of this.cache) {
				if (path.dirname(cached.getDirectory()) === path.resolve(directory) && !ids.has(id)) {
					await this.deleteCache(id);
				}
			}

			result.push(...temp);
		}

		this.isIndexed = true;
		// 扫描是全量视角，只有这里能判断合并关系是否还指向存在的系列；
		// 有根没扫到时「不在 result 里」不等于「已被删除」，必须跳过，见 unavailableRoots。
		if (!unavailableRoots.length) {
			await Series.normalizeMergeRelations(result);
		}
		return result;
	}

	/**
	 * 刷新所有视频系列信息，移除不存在于配置目录中的视频系列，并更新视频系列信息
	 *
	 * @param seriesId 视频系列 id，如果指定，只刷新该系列的缓存
	 */
	public static async updateSeries(seriesId?: string) {
		// 移除不存在于配置目录中的视频系列
		for (const [key, series] of this.cache) {
			if (seriesId && key !== seriesId) {
				continue;
			}
			const seriesPath = series.getDirectory();
			if (!(await this.isAllowedDirectory(seriesPath)) || !(await isDirectory(seriesPath))) {
				await this.deleteCache(key);
			}
		}
		const allSeries = await this.getAllSeries(true);
		const libraries = new Set<LibraryRoot>();
		for (const series of allSeries) {
			if (seriesId && (await series.id) !== seriesId) {
				continue;
			}
			await series.refreshConfig();
			libraries.add(series.getLibrary());
			for (const season of await series.refreshSeasons()) {
				// 季重扫已为缓存季重启集扫描、新季构造时也已启动，等同一轮结果即可；
				// 再显式调用 `Episode.getAllEpisodes()` 会对同一季并发重复扫描。
				await season.episodes;
			}
		}
		// 刷新接口/上传等调用方要等持久化完成后才能返回成功，直接 flush 不走防抖窗口。
		await Promise.all([...libraries].map((library) => library.flush()));
	}

	/**
	 * 根据视频系列 id 获取视频系列实例
	 *
	 * @param seriesId 视频系列 id
	 */
	public static async getSeriesById(seriesId: string) {
		if (this.hasCache(seriesId)) {
			const series = this.getCache<Series>(seriesId)!;
			const seriesPath = series.getDirectory();
			// 缓存只保存内存对象，文件系统被外部删除后必须在读取时再次确认有效性。
			if ((await this.isAllowedDirectory(seriesPath)) && (await isDirectory(seriesPath))) {
				return series;
			}
			await this.deleteCache(seriesId);
		}
		const allSeries = await this.getAllSeries();
		for (const series of allSeries) {
			if ((await series.id) === seriesId) {
				return series;
			}
		}
		throw new NotFoundError('Not Found', `没有找到 id 为 ${seriesId} 的视频系列`, 'text/plain');
	}

	/**
	 * 根据视频季 id 获取视频季实例
	 *
	 * @param seasonId 视频季 id
	 */
	public static async getSeasonById(seasonId: string) {
		if (Season.hasCache(seasonId)) {
			const season = Season.getCache<Season>(seasonId)!;
			if ((await this.isAllowedDirectory(season.getDirectory())) && (await isDirectory(season.getDirectory()))) {
				return season;
			}
			await Season.deleteCache(seasonId);
		}
		const allSeries = await this.getAllSeries();
		for (const series of allSeries) {
			const seasons = await series.seasons;
			for (const season of seasons) {
				if ((await season.id) === seasonId) {
					return season;
				}
			}
		}
		throw new NotFoundError('Not Found', `没有找到 id 为 ${seasonId} 的视频季`, 'text/plain');
	}

	/**
	 * 根据视频集 id 获取视频集实例
	 *
	 * @param episodeId 视频集 id
	 */
	public static async getEpisodeById(episodeId: string) {
		if (Episode.hasCache(episodeId)) {
			const episode = Episode.getCache<Episode>(episodeId)!;
			if (
				(await this.isAllowedDirectory(episode.getDirectory())) &&
				(await isFileExist(episode.getDirectory()))
			) {
				return episode;
			}
			await Episode.deleteCache(episodeId);
		}
		const allSeries = await this.getAllSeries();
		for (const series of allSeries) {
			const seasons = await Season.getAllSeasons(series);
			for (const season of seasons) {
				for (const episode of await season.episodes) {
					if ((await episode.id) === episodeId) {
						return episode;
					}
				}
			}
		}
		throw new NotFoundError('Not Found', `没有找到 id 为 ${episodeId} 的视频集`, 'text/plain');
	}

	/**
	 * 合并关系归属索引：成员 id → 主系列 id。
	 *
	 * 合并关系只记录在主系列上，判断「某个系列是否已被合并」必须扫全量。
	 * 只在合并校验内部使用，不对外暴露：让调用方各自扫描一遍会写出第二套归属规则。
	 */
	private static async getMergeOwnerIndex() {
		const owners = new Map<string, string>();
		for (const series of await this.getAllSeries()) {
			const id = await series.id;
			for (const memberId of await series.mergedIds) {
				owners.set(memberId, id);
			}
		}
		return owners;
	}

	/**
	 * 把 `sourceId` 并入 `targetId`（后者成为主系列）。
	 *
	 * 合并是展平的：源系列自身的成员会一并转移给目标，源系列的成员列表清空。
	 * 否则会出现「主系列本身又是别人的成员」的链式结构，详情页季归属无法唯一确定。
	 *
	 * @returns 写入后的主系列与被并入的源系列
	 */
	public static async mergeSeries(sourceId: string, targetId: string) {
		if (sourceId === targetId) {
			throw new ApiError(Status.Failed, '不能将系列合并到自身', '不能将系列合并到自身');
		}
		const [source, target] = await Promise.all([this.getSeriesById(sourceId), this.getSeriesById(targetId)]);
		const owners = await this.getMergeOwnerIndex();
		if (owners.has(sourceId)) {
			throw new ApiError(Status.Failed, '该系列已属于其它合并组，请先脱离', '该系列已属于其它合并组，请先脱离');
		}
		if (owners.has(targetId)) {
			throw new ApiError(Status.Failed, '目标系列已被合并，不能作为主系列', '目标系列已被合并，不能作为主系列');
		}

		const sourceMembers = await source.mergedIds;
		await target.addMergedIds([sourceId, ...sourceMembers]);
		await source.updateMergedIds([]);
		// 源系列不再是主系列，它记录的组内顺序随成员一起失效：
		// 被展平转移的季与图片会按默认顺序追加到目标组的末尾。
		await source.write('mergedSeasonOrder', []);
		await source.write('mergedImageOrder', []);
		await Promise.all([source.waitDataSave(), target.waitDataSave()]);
		return { main: target, member: source };
	}

	/**
	 * 让 `memberId` 从 `mainId` 的合并组中脱离。
	 *
	 * 只改动主系列：成员系列自身不保存反向引用，脱离后立即回到独立状态。
	 */
	public static async detachSeries(mainId: string, memberId: string) {
		const main = await this.getSeriesById(mainId);
		const members = await main.mergedIds;
		if (!members.includes(memberId)) {
			throw new ApiError(Status.Failed, '该系列不在此合并组中', '该系列不在此合并组中');
		}
		await main.updateMergedIds(members.filter((id) => id !== memberId));
		await main.pruneMergeOrder(await this.getSeriesById(memberId));
		await main.waitDataSave();
		return main;
	}

	/**
	 * 扫描完成后修正合并关系。
	 *
	 * 磁盘上的系列可能被外部删除，或数据文件被手工编辑，留下悬空 id、重复项、链式合并。
	 * 规范化结果与内存值不同的系列才写回，避免每次扫描都产生无意义的磁盘写入。
	 */
	private static async normalizeMergeRelations(list: Series[]) {
		const groups = new Map<string, string[]>();
		const instances = new Map<string, Series>();
		for (const series of list) {
			const id = await series.id;
			instances.set(id, series);
			groups.set(id, (await series.mergedIds).slice());
		}

		const normalized = normalizeMergeGroups(groups);
		const changed: Series[] = [];
		for (const [id, members] of normalized) {
			const current = groups.get(id)!;
			if (current.length === members.length && current.every((member, index) => member === members[index])) {
				continue;
			}
			const series = instances.get(id)!;
			await series.updateMergedIds(members);
			changed.push(series);
		}
		await Promise.all(changed.map((series) => series.waitDataSave()));
	}

	private seriesName!: string;
	private directory!: string;
	private library!: LibraryRoot;
	private hashId!: string;
	private seasonSortQueue: Promise<void> = Promise.resolve();
	private seasonPromise?: Promise<Season[]>;
	/**
	 * 主季资料源（已把「本系列的季 / 合并成员的季」统一成纯数据）。
	 *
	 * 五个投影字段共用这一个 Promise：解析一次要读指针 + 可能跨系列读另一个系列的文件，
	 * 逐字段各解析一次等于五次 IO。失效点只有 `invalidateProfile()` 一处——
	 * 季写入、切换指针、合并成员变更都会走到那里（跨系列的情形由 `main-season-hold` 通知）。
	 */
	private mainSourcePromise?: Promise<MainSeasonSource | undefined>;

	/**
	 * 配置与对外值不一致的字段必须留在这里，`getValue()` 通过 `collect()` 取值时才生效：
	 * - `images`：配置存「引用名 + 排序」，对外是按排序拼接的绝对路径；
	 * - `path`：v2 不落盘，DTO 由库根 + 系列目录名派生；
	 * - `mergedImageOrder`：配置存图序键，对外是绝对路径。
	 */
	protected readonly readers: FieldReaders<SeriesStore, SeriesValue> = {
		path: () => this.directory,
		images: (store) =>
			store.images
				.slice()
				.sort((a, b) => a.sort - b.sort)
				.map((image) => path.join(this.directory, image.path)),
		mergedImageOrder: (store) => this.library.decodeImageOrder(store.mergedImageOrder),
		// 以下四个字段是主季的投影：主季「设置过」才取主季值，否则保留系列自身默认值。
		// 派生只发生在读取层，配置里的系列字段永远不被同步改写。
		//
		// **标题不投影**：系列标题与季标题互相独立，详情页/首页卡片始终用系列自己的标题。
		//
		// 主季可以指向合并成员系列的季，所以资料源要异步解析一次（`mainSeasonSource` 带缓存），
		// 四个字段共用同一个 Promise：`field()` 的 `.then` 会把它拍平，DTO 拿到的仍是值。
		description: (store) => this.mainSeasonSource.then((season) => pickSeriesDescription(store, season)),
		date: (store) => this.mainSeasonSource.then((season) => pickSeriesDate(store, season)),
		types: (store) => this.mainSeasonSource.then((season) => pickSeriesTypes(store, season)),
		status: (store) => this.mainSeasonSource.then((season) => pickSeriesStatus(store, season)),
	};

	/**
	 * @param rootDirectory 视频系列根目录绝对路径（必须已由 `LibraryRoot.loadAll` 加载）
	 * @param seriesName 系列目录名
	 */
	constructor(rootDirectory: string, seriesName: string) {
		// id 依赖库前缀，必须在 super() 之前算出（要当缓存键），此时 this 还不可用。
		const library = LibraryRoot.get(rootDirectory);
		const directory = path.join(path.resolve(rootDirectory), seriesName);
		const id = library.makeId(seriesName);
		if (Series.cache.has(id)) {
			return Series.cache.get(id)!;
		}

		super();

		Series.cache.set(id, this);

		this.directory = directory;
		this.seriesName = seriesName;
		this.hashId = id;
		this.library = library;

		const { resolve, reject, promise } = createPromise<SeriesStore>();
		this.store = promise;
		// 季关系在构造时即开始派生（与原 registerSeasons 的时机一致），
		// 缓存回收等清理路径读取的是已完成或进行中的扫描结果。
		this.seasonPromise = promise.then(() => Season.getAllSeasons(this));
		const fail: PromiseReject = (error) => {
			// 初始化失败的 Promise 不能留在缓存中，否则后续访问会一直复用失败结果。
			Series.cache.delete(id);
			reject(error);
		};

		this.initialize(resolve, fail).catch(fail);
	}

	/**
	 * 获取视频系列信息，包含视频季和视频集信息
	 */
	public async getValue(): Promise<ISeries> {
		const [value, seasons] = await Promise.all([
			this.collect(Series.VALUE_FIELDS),
			this.seasons.then((seasons) => Promise.all(seasons.map((season) => season.getValue()))),
		]);
		return { ...value, seasons };
	}

	/**
	 * 获取视频系列信息，不包含视频季信息
	 */
	public async getValueOmitSeasons(): Promise<SeriesValue> {
		return await this.collect(Series.VALUE_FIELDS);
	}

	/**
	 * 列表接口 DTO：系列摘要 + 季摘要（`seasonEntries`）。
	 *
	 * 季摘要刻意不叫 `seasons`：详情 DTO 的 `seasons` 是完整季（含 episodes），
	 * 同名会让「顺手拿来构造 Season 实例」变成静默 bug。列表体积因此增长有限
	 * （每季只有几个短字段 + 首图路径），一次请求就能渲染按季视图，不产生第二套缓存。
	 */
	public async getValueForIndex(): Promise<SeriesIndexItem> {
		const [value, seasons] = await Promise.all([this.collect(Series.VALUE_FIELDS), this.seasons]);
		const seasonEntries = await Promise.all(seasons.map((season) => season.getValueForIndex()));
		return { ...value, seasonEntries };
	}

	public toJSON() {
		return `[series ${this.seriesName}]`;
	}

	public getSeriesName() {
		return this.seriesName;
	}

	/** 系列 id（构造时已算好）；供季的 `seriesId` reader 同步取用 */
	public getSeriesId() {
		return this.hashId;
	}

	/**
	 * 获取视频系列目录绝对路径
	 */
	public getDirectory() {
		return this.directory;
	}

	public getConfig() {
		return this.store;
	}

	/** 当前系列所属的库（库文件读写、id 派生、图序编解码的唯一入口） */
	public getLibrary() {
		return this.library;
	}

	/** 由系列名继续拼接下层目录名，得到季/集的库内相对路径并生成 id */
	public makeId(...segments: string[]) {
		return this.library.makeId(this.seriesName, ...segments);
	}

	/**
	 * 等待数据保存完成。
	 *
	 * 默认立即落盘（交互写接口响应前不等防抖窗口）；扫描循环内部显式传
	 * `{ flush: false }`，保持防抖合并写盘，避免逐季扫描触发大量整库重写。
	 */
	public async waitDataSave(options: { flush?: boolean } = {}) {
		return options.flush === false ? await this.library.save() : await this.library.flush();
	}

	/**
	 * 获取系列初始化的 promise 示例，可以判断内部是否出现异常
	 */
	public getPromise() {
		return this.store;
	}

	// region 属性代理
	public get id() {
		return this.field('id');
	}

	public get path() {
		return this.field('path');
	}

	public get name() {
		return this.field('name');
	}

	public get title() {
		return this.field('title');
	}

	public get images() {
		return this.field('images');
	}

	public get description() {
		return this.field('description');
	}

	public get date() {
		return this.field('date');
	}

	public get types() {
		return this.field('types');
	}

	/**
	 * 主季 id：系列展示字段的来源季，空串表示没有主季（读系列自身默认值）。
	 *
	 * 只存指针，不改写系列字段，因此删除主季时清空它即可让系列恢复原数据。
	 */
	public get mainSeasonId() {
		return this.field('mainSeasonId');
	}

	/** 已并入当前系列的成员 id 数组，顺序即叠层顺序与详情页季分组顺序 */
	public get mergedIds() {
		return this.field('mergedIds');
	}

	/** 合并组内季的最终顺序，元素为季 id；未覆盖的季按默认顺序追加 */
	public get mergedSeasonOrder() {
		return this.field('mergedSeasonOrder');
	}

	/** 合并组内图片的最终顺序，元素为图片绝对路径；未覆盖的图片按默认顺序追加 */
	public get mergedImageOrder() {
		return this.field('mergedImageOrder');
	}

	public get status() {
		return this.field('status');
	}

	public get seasons() {
		return (this.seasonPromise ??= this.store.then(() => Season.getAllSeasons(this)));
	}

	/** 主季资料源；解析失败或指针悬空都当作「没有主季」 */
	private get mainSeasonSource() {
		return (this.mainSourcePromise ??= this.resolveMainSeasonSource().catch(() => void 0));
	}

	/**
	 * 解析指针指向的资料源：先在本系列找，再按 `mergedIds` 顺序找合并成员。
	 *
	 * 跨系列只发生在**展示层合并**的组内：那两个季本来就是同一个页面上的两块，
	 * 让页头资料跟着它们切换才不会出现「下拉里有一项、页头却不理它」。
	 * 找到一个就 `holdMainSeason()` 登记，让成员季后续的写入也能把本系列的投影缓存打掉。
	 */
	private async resolveMainSeasonSource() {
		const store = await this.store;
		const mainSeasonId = store.mainSeasonId;
		if (!mainSeasonId) {
			return void 0;
		}
		const own = store.seasons.find((season) => season.id === mainSeasonId);
		if (own) {
			return mainSeasonSourceOf(own);
		}
		for (const memberId of store.mergedIds) {
			const member = await Series.getSeriesById(memberId).catch(() => null);
			if (!member) {
				continue;
			}
			const memberStore = await member.getConfig();
			const found = memberStore.seasons.find((season) => season.id === mainSeasonId);
			if (found) {
				holdMainSeason(mainSeasonId, this);
				return mainSeasonSourceOf(found);
			}
		}
		return void 0;
	}
	// endregion

	/** 配置被原地改写后，系列字段与季关系都需要重新派生 */
	protected invalidate() {
		// 关系 Promise 与字段缓存一起失效，并按构造时的时机重新开始扫描。
		this.seasonPromise = this.store.then(() => Season.getAllSeasons(this));
		// 主季资料源也要重解析：指针可能已被规范化改写，合并成员也可能变了
		this.mainSourcePromise = void 0;
		// 字段缓存由基类按 key 管理。
		super.invalidate();
	}

	/**
	 * 主季资料写入后，让投影字段重新派生。
	 *
	 * 由 `Season.write()` / `Season.mutate()` 统一调用：写入口只有一处，失效点也只有一处，
	 * 调用方不需要记得刷新，也不会出现「系列标题还是同步前的值」。
	 */
	public invalidateProfile() {
		// 资料源本身要重新解析（指针变了、成员季变了、合并组变了）
		this.mainSourcePromise = void 0;
		for (const key of Series.PROFILE_FIELDS) {
			this.invalidateField(key);
		}
	}

	// region 更新数据方法，更新后会自动派生对应 get 属性
	/**
	 * 更新系列标题。
	 *
	 * 空字符串（含纯空白）表示恢复默认标题，即系列目录名。与 `resolveTitleConfig()`
	 * 的 `config.title || name` 同一规则，保证写入结果与刷新后的解析结果一致。
	 */
	public async updateTitle(title: string) {
		await this.write('title', title.trim() || (await this.name));
	}

	public async updateDescription(description: string) {
		await this.write('description', description);
	}

	/**
	 * 覆盖系列图集（同时定义顺序）。
	 *
	 * @param imageRefs `.img/<文件名>` 引用数组（系列目录内相对路径），不要传绝对路径。
	 *                  入参即最终集合与顺序，不存在的引用被过滤；全空时保持原配置。
	 *                  **要清空图集请用 `replaceImages([])`**：空数组在这里是「没有有效值」，
	 *                  不是「删除全部引用」。
	 */
	public async updateImages(imageRefs: string[]) {
		const filterImages = await this.filterImageRefs(imageRefs);
		if (!filterImages.length) {
			return;
		}
		await this.write(
			'images',
			filterImages.map((image, index) => {
				return { path: image, sort: index + 1 } satisfies SeriesImagesStoreStruct[number];
			}),
		);
	}

	/**
	 * 覆盖系列图集（严格版）。
	 *
	 * 与 `updateImages()` 的差别只有两条：任一项无效就整次拒绝（不静默丢项），
	 * 且空数组表示清空。同步写入用它——用户在确认页排好的顺序少一张都会被发现，
	 * 而普通的「设置图集」入口仍保留过滤语义。
	 */
	public async replaceImages(imageRefs: string[]) {
		const unique = [...new Set(imageRefs)];
		const valid = await this.filterImageRefs(unique);
		if (valid.length !== unique.length) {
			const message = '图片引用不存在或不在本系列的 .img 内';
			throw new ApiError(Status.Failed, message, message);
		}
		await this.write(
			'images',
			unique.map((image, index) => {
				return { path: image, sort: index + 1 } satisfies SeriesImagesStoreStruct[number];
			}),
		);
	}

	/**
	 * 向视频系列图集追加图片。
	 *
	 * @param imageRefs `.img/<文件名>` 引用数组
	 */
	public async addImages(imageRefs: string[]) {
		if (!imageRefs.length) {
			return;
		}
		const filterImages = await this.filterImageRefs(imageRefs);
		if (!filterImages.length) {
			return;
		}
		await this.mutate('images', (images) => {
			// 追加语义要幂等：已存在的引用不重复写入，批次内的重复项也只保留一个。
			const names = new Set(images.map((image) => image.path));
			const append = [] as string[];
			for (const image of filterImages) {
				if (names.has(image)) {
					continue;
				}
				names.add(image);
				append.push(image);
			}
			if (!append.length) {
				return;
			}
			const maxSort = Math.max(0, ...images.map((image) => image.sort));
			images.push(
				...append.map((image, index) => {
					return { path: image, sort: maxSort + index + 1 } satisfies SeriesImagesStoreStruct[number];
				}),
			);
		});
	}

	/**
	 * 从视频系列图集中移除指定图片（只改引用，不删文件）。
	 *
	 * @param imageRefs `.img/<文件名>` 引用数组
	 */
	public async removeImages(imageRefs: string[]) {
		if (!imageRefs.length) {
			return;
		}
		const filterImages = imageRefs.filter((image) => image);
		// 重编号必须按当前排序进行，否则配置数组的写入顺序会决定剩余图片的展示顺序。
		const oldImages = (await this.imagesRaw()).slice().sort((a, b) => a.sort - b.sort);
		const newImages = [] as SeriesImagesStoreStruct;
		for (const image of oldImages) {
			if (!filterImages.find((img) => img === image.path)) {
				newImages.push({ path: image.path, sort: newImages.length + 1 });
			}
		}
		if (oldImages.length !== newImages.length) {
			await this.write('images', newImages);
		}
	}

	public async updateDate(year: number, month: number) {
		await this.write('date', [year, month]);
	}

	public async removeDate() {
		await this.write('date', []);
	}

	public async updateTypes(types: number[]) {
		await this.write('types', types);
	}

	public async addTypes(types: number[]) {
		if (!types.length) {
			return;
		}
		// 追加语义要幂等：重复提交同一批类型不能写出重复项。
		await this.mutate('types', (current) => {
			for (const type of types) {
				if (!current.includes(type)) {
					current.push(type);
				}
			}
		});
	}

	public async removeTypes(types: number[]) {
		if (!types.length) {
			return;
		}
		await this.write(
			'types',
			(await this.store).types.filter((type) => !types.includes(type)),
		);
	}

	public async updateStatus(status: number) {
		await this.write('status', status);
	}

	/**
	 * 取主季实例；指针为空或悬空时返回 `undefined`。
	 *
	 * 「悬空」按回落处理而不是报错：季目录被手动删除后指针会失效，
	 * 此时系列回到自身默认字段即可，不需要扫描阶段改写配置。
	 *
	 * 指针可以指向**合并成员系列**的季：那时返回的是成员系列下的季实例，
	 * 之后的资料写入就落在它自己的文件里（两个系列各存各的，合并只是展示聚合）。
	 */
	public async getMainSeason() {
		const store = await this.store;
		const mainSeasonId = store.mainSeasonId;
		if (!mainSeasonId) {
			return void 0;
		}
		for (const season of await this.seasons) {
			if ((await season.id) === mainSeasonId) {
				return season;
			}
		}
		const member = await Series.getSeasonById(mainSeasonId).catch(() => null);
		if (!member || !(await this.ownsSeason(member))) {
			return void 0;
		}
		// 写入前先登记：写的是别人的季，`Season.write()` 只能通知它自己的父系列
		holdMainSeason(mainSeasonId, this);
		return member;
	}

	/**
	 * 这一季是否属于本系列或它的合并成员。
	 *
	 * 主季可选范围就是「这个页面上能看到的季」：合并组的成员是独立系列，
	 * 所以归属判断要顺着 `mergedIds` 走一层。
	 */
	public async ownsSeason(season: Season) {
		const owner = season.getSeries();
		if (owner === this) {
			return true;
		}
		const ownerId = await owner.id;
		return (await this.mergedIds).includes(ownerId);
	}

	/**
	 * 设置主季：系列展示字段的来源季。
	 *
	 * 只校验「这个季属于本系列或它的合并成员」。**不校验是否绑定条目** ——
	 * 季资料可以是手填的，绑定只决定「能不能再同步」；「候选必须有资料」是接口层的产品约束。
	 */
	public async setMainSeason(seasonId: string) {
		const store = await this.store;
		// 常见路径先查本系列（纯内存）：`getSeasonById()` 会做目录存在性检查，
		// 同步一次要设很多季，没必要每次都走文件系统。
		if (!store.seasons.some((season) => season.id === seasonId)) {
			const season = await Series.getSeasonById(seasonId).catch(() => null);
			if (!season || !(await this.ownsSeason(season))) {
				const message = '主季必须是本系列或合并组内的季';
				throw new ApiError(Status.Failed, message, message);
			}
		}
		const previous = store.mainSeasonId;
		await this.write('mainSeasonId', seasonId);
		releaseMainSeason(previous, this);
		holdMainSeason(seasonId, this);
		// 指针变了，投影字段必须重新派生（`write()` 只失效指针自身）。
		this.invalidateProfile();
	}

	/**
	 * 清空主季指针，系列回到自身默认字段。
	 *
	 * 内部使用：只在**删除该季**时调用。接口不提供「取消主季」，主季一旦绑定就不可摘除。
	 */
	public async clearMainSeason() {
		const previous = (await this.store).mainSeasonId;
		await this.write('mainSeasonId', '');
		releaseMainSeason(previous, this);
		this.invalidateProfile();
	}
	/**
	 * 覆盖合并成员列表。
	 *
	 * 追加语义要幂等：已存在的成员不重复写入，也绝不能把自己写成自己的成员。
	 */
	public async addMergedIds(ids: string[]) {
		if (!ids.length) {
			return;
		}
		await this.mutate('mergedIds', (current) => {
			for (const id of ids) {
				if (id && id !== this.hashId && !current.includes(id)) {
					current.push(id);
				}
			}
		});
		// 合并成员是主季的候选来源：成员变动后投影必须重解析
		// （指针可能正好指向新加入/被移除的那个系列里的季）
		this.invalidateProfile();
	}

	/** 按给定数组覆盖成员列表，用于脱离与规范化写回 */
	public async updateMergedIds(ids: string[]) {
		const next = ids.filter((id, index) => id && id !== this.hashId && ids.indexOf(id) === index);
		await this.write('mergedIds', next);
		// 脱离后指针可能指着一个不再属于本组的季：交给投影回落系列自身字段
		this.invalidateProfile();
	}

	/**
	 * 按前端提交的完整顺序重写合并组的季顺序。
	 *
	 * 合并组内的季跨多个系列，单个系列的「移动到第 N 位」无法表达跨系列位置，
	 * 因此这里接收**最终顺序**（季 id 数组），而不是位置号：
	 *
	 * 1. 顺序记录到主系列的 `mergedSeasonOrder`，详情页按它渲染；
	 * 2. 每个系列自己的季仍按该系列在全局顺序中的子序重编号 `1..n`，
	 *    这样脱离合并后单系列的顺序与合并期间看到的一致；
	 * 3. 没有出现在入参里的季按默认顺序追加在末尾，调用方漏传不会丢季。
	 *
	 * 传入不属于当前合并组的季 id（含悬空 id）与重复 id 会整次拒绝，不落半截数据。
	 *
	 * @returns 落库后的完整顺序
	 */
	public async rewriteMergedSeasonOrder(seasonIds: string[]) {
		// 与单系列排序共用同一条队列：两种写入口必须串行，否则会互相覆盖 sort
		const task = this.seasonSortQueue.then(() => this.doRewriteMergedSeasonOrder(seasonIds));
		// 队列只关心「上一个任务结束」，不传递返回值，也不让失败中断后续任务
		this.seasonSortQueue = task.then(
			() => {},
			() => {},
		);
		return await task;
	}

	/**
	 * 按前端提交的完整顺序重写「系列详情页可见图片」的顺序。
	 *
	 * 池子 = 合并组内每个系列的图集 + 它们的**每个季**的图集（绝对路径去重前先按实体分组）。
	 * 写回三处，缺任一处都会让顺序在某个入口回弹：
	 *
	 * 1. 主系列的 `mergedImageOrder`（存储为图序键），可见实体数 > 1 时才有意义；
	 * 2. 每个系列自己的 `images` 子序；
	 * 3. **每个季自己的 `images` 子序**（漏掉它，季图拖到最前后离开详情页就回到旧顺序）。
	 *
	 * 不属于可见集合或已从磁盘删除的路径直接跳过：界面可能传来外部删文件之前的旧快照。
	 *
	 * @returns 落库后的完整顺序（绝对路径）
	 */
	public async updateImageOrder(images: string[]) {
		const group = await this.getMergeGroup();
		const seasonsBySeries = new Map<Series, Season[]>();
		/** 每个实体自己的图片（保留重复引用：同一张图可能既是系列封面又是季封面） */
		const ownPaths = new Map<Series | Season, string[]>();
		const pool: Array<{ owner: Series | Season; path: string }> = [];
		for (const series of group) {
			const seasons = await series.seasons;
			seasonsBySeries.set(series, seasons);
			const seriesImages = await series.images;
			ownPaths.set(series, seriesImages);
			for (const image of seriesImages) {
				pool.push({ owner: series, path: image });
			}
			for (const season of seasons) {
				const seasonImages = await season.images;
				ownPaths.set(season, seasonImages);
				for (const image of seasonImages) {
					pool.push({ owner: season, path: image });
				}
			}
		}
		if (!pool.length) {
			await this.write('mergedImageOrder', []);
			return [];
		}
		// 统一解析成绝对路径再比较：客户端可能回传不同分隔符或大小写形式的同一路径
		const ordered = applyExplicitOrder(
			pool,
			images.map((image) => path.resolve(image)),
			(item) => path.resolve(item.path),
		);
		// `applyExplicitOrder` 按路径去重：同一文件被系列与季同时引用时，池里只会留下先出现
		// 的那个 owner。子序**不能**从去重后的 ordered 反推，否则另一边的引用会被写成空数组
		// （季封面在系列也引用同一张图时静默丢失）。这里按最终名次对每个实体自己的引用排序，
		// 保留各自完整的引用集合；未进入最终顺序的按原相对顺序排到末尾。
		const rank = new Map<string, number>();
		ordered.forEach((item, index) => {
			const key = path.resolve(item.path);
			if (!rank.has(key)) {
				rank.set(key, index);
			}
		});
		const sortOwn = (paths: string[]) =>
			paths
				.map((image, index) => ({
					image,
					index,
					rank: rank.get(path.resolve(image)) ?? Number.MAX_SAFE_INTEGER,
				}))
				.sort((left, right) => left.rank - right.rank || left.index - right.index)
				.map((item) => item.image);
		const order = ordered.map((item) => item.path);
		const entityCount =
			group.length + [...seasonsBySeries.values()].reduce((count, list) => count + list.length, 0);
		// 落盘用图序键 `<idPrefix>/<相对路径>`：换机器不失效。只有一个可见实体时清空，
		// 避免留下指向不存在池子的残留键。
		await this.write('mergedImageOrder', entityCount > 1 ? this.library.encodeImageOrder(order) : []);
		for (const series of group) {
			const own = sortOwn(ownPaths.get(series) ?? []);
			await series.write(
				'images',
				own.map((image, index) => ({ path: series.imageRefOf(image), sort: index + 1 })),
			);
			for (const season of seasonsBySeries.get(series) ?? []) {
				const seasonOwn = sortOwn(ownPaths.get(season) ?? []);
				await season.writeImageOrder(seasonOwn.map((image) => series.imageRefOf(image)));
			}
		}
		// 成员可能在别的根目录下，各自的库文件必须全部落盘后才算成功
		await Promise.all(group.map((series) => series.waitDataSave()));
		return order;
	}

	/**
	 * 兼容旧入口 `PUT /series/:id/merge/images`。
	 *
	 * 合并组的图片顺序已并入「系列详情页统一图序」，旧端点保留只为不让旧前端 404；
	 * 新代码一律走 `updateImageOrder()`。
	 */
	public async updateMergedImageOrder(images: string[]) {
		return await this.updateImageOrder(images);
	}

	/**
	 * 取当前系列的合并组：主系列自身在首位，随后按 `mergedIds` 顺序。
	 *
	 * 悬空成员直接跳过——它由扫描时的 `normalizeMergeGroups()` 清理，
	 * 不该让一次排序请求因为一条失效引用整体失败。
	 */
	private async getMergeGroup() {
		const group: Series[] = [this];
		for (const id of await this.mergedIds) {
			if (id === this.hashId || group.some((item) => item.hashId === id)) {
				continue;
			}
			try {
				group.push(await Series.getSeriesById(id));
			} catch {
				// 成员目录已被删除，等下一次扫描清理配置
			}
		}
		return group;
	}

	private async doRewriteMergedSeasonOrder(seasonIds: string[]) {
		const group = await this.getMergeGroup();
		const entries: Array<{ series: Series; season: Season; id: string; sort: number }> = [];
		for (const series of group) {
			for (const season of await series.seasons) {
				entries.push({ series, season, id: await season.id, sort: await season.sort });
			}
		}
		if (!entries.length) {
			await this.write('mergedSeasonOrder', []);
			return [];
		}
		const known = new Set(entries.map((item) => item.id));
		const seen = new Set<string>();
		for (const id of seasonIds) {
			if (!known.has(id)) {
				const message = `季 ${id} 不属于当前合并组，无法参与排序`;
				throw new ApiError(Status.Failed, message, message);
			}
			if (seen.has(id)) {
				const message = `季 ${id} 在排序数组中重复出现`;
				throw new ApiError(Status.Failed, message, message);
			}
			seen.add(id);
		}

		// 默认顺序：按当前 sort 排；同 sort 时保持收集顺序（主系列在前、成员按 mergedIds）
		entries.sort((a, b) => a.sort - b.sort);
		const ordered = applyExplicitOrder(entries, seasonIds, (item) => item.id);
		const order = ordered.map((item) => item.id);
		await this.write('mergedSeasonOrder', group.length > 1 ? order : []);

		// 各系列按自己在全局顺序中的子序重编号，并原地重排缓存数组，
		// 保证接口返回的顺序与落库结果一致（只改 sort 不重排会让 GET 返回旧顺序）。
		for (const series of group) {
			const own = ordered.filter((item) => item.series === series).map((item) => item.season);
			for (let index = 0; index < own.length; index++) {
				await own[index]!.rewriteSort(index + 1);
			}
			const seasons = await series.seasons;
			seasons.splice(0, seasons.length, ...own);
		}
		// 各系列可能属于不同的根目录（各自的 DATA_FILE），必须等全部落盘再返回，
		// 否则接口已返回成功、成员的顺序却还停在内存里。
		await Promise.all(group.map((series) => series.waitDataSave()));
		return order;
	}

	/**
	 * 脱离合并时清理主系列上属于该成员的顺序记录。
	 *
	 * 不清也不会渲染错误（合成顺序时会跳过未知项），但成员以后被重新合并回来时
	 * 会带着旧位置复活，与用户当时的预期不符。
	 */
	private async pruneMergeOrder(member: Series) {
		const seasons = await member.seasons;
		const seasonIds = new Set(await Promise.all(seasons.map((season) => season.id)));
		// 成员的**季图**也在主系列的可见图序里；只清系列图会留下键，脱离后主系列仍能解出
		// 那些图片（详情页的池子过滤能挡住，但 DTO 里是脏数据，重新合并时还会带旧位置复活）。
		const memberImages = await member.images;
		const seasonImages = (await Promise.all(seasons.map((season) => season.images))).flat();
		const imagePaths = new Set([...memberImages, ...seasonImages].map((image) => path.resolve(image)));
		const currentSeasons = await this.mergedSeasonOrder;
		if (currentSeasons.some((id) => seasonIds.has(id))) {
			await this.write(
				'mergedSeasonOrder',
				currentSeasons.filter((id) => !seasonIds.has(id)),
			);
		}
		// `mergedImageOrder` 对外是绝对路径，存储是图序键：过滤在绝对路径上做，写回时重新编码。
		const currentImages = await this.mergedImageOrder;
		if (currentImages.some((image) => imagePaths.has(path.resolve(image)))) {
			await this.write(
				'mergedImageOrder',
				this.library.encodeImageOrder(currentImages.filter((image) => !imagePaths.has(path.resolve(image)))),
			);
		}
	}

	/**
	 * 读取配置中的原始图片记录（未拼接路径、未排序）。
	 *
	 * 仅内部增删逻辑使用，对外统一暴露 `images` 完整路径数组。
	 */
	private async imagesRaw() {
		return (await this.store).images;
	}

	/**
	 * 从配置里的原始记录（`{ path, sort }[]`）派生有效图集。
	 *
	 * 只做两件事：丢掉不合法或文件已不存在的引用（包括指向系列根目录的旧引用）、按 sort 排序。
	 * **不扫描 `.img` 新增引用**，也不写盘：扫描不该给库文件带来意外变更。
	 */
	private async resolveImageRefs(value: unknown): Promise<SeriesImagesStoreStruct> {
		if (!Array.isArray(value)) {
			return [];
		}
		const sortMap = new Map<string, number>();
		for (const item of value) {
			if (!item || typeof item !== 'object') {
				continue;
			}
			const reference = (item as { path?: unknown }).path;
			const sort = (item as { sort?: unknown }).sort;
			if (typeof reference === 'string' && !sortMap.has(reference)) {
				sortMap.set(reference, typeof sort === 'number' && Number.isFinite(sort) ? sort : sortMap.size + 1);
			}
		}
		const valid = await this.filterImageRefs([...sortMap.keys()]);
		return valid
			.map((reference, index) => ({ path: reference, sort: sortMap.get(reference) ?? index + 1 }))
			.sort((a, b) => a.sort - b.sort);
	}

	/** 系列目录内的绝对路径 → 库内相对引用（`.img/x.jpg`）；池内图片都来自本系列，必定能转换 */
	public imageRefOf(absolute: string) {
		return path.relative(this.directory, absolute).split(path.sep).join('/');
	}

	/**
	 * 列出 `.img/` 里的图片文件与引用情况。
	 *
	 * 枚举目录而不是读 `Series.images`：图片选择器的「已有图片」需要看到未引用的文件，
	 * 而扫描并不自动登记它们。只返回允许扩展名的普通文件，跳过点开头的临时文件。
	 */
	public async getImageLibrary(): Promise<SeriesImageFile[]> {
		const directory = path.join(this.directory, IMAGE_DIR_NAME);
		// `.img` 不存在视为无图，不报错
		const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => null);
		if (!entries) {
			return [];
		}
		// 列图片是图片选择器与清理的必经路径：旧库里 `.img` 没隐藏时在这里补一次
		await ensureHidden(directory);

		const seriesImages = (await this.imagesRaw()).slice().sort((a, b) => a.sort - b.sort);
		const seasonUsage = new Map<string, Array<{ seasonId: string; sort: number }>>();
		for (const season of await this.seasons) {
			const seasonId = await season.id;
			for (const entry of await season.imageEntries()) {
				const usage = seasonUsage.get(entry.path) ?? [];
				usage.push({ seasonId, sort: entry.sort });
				seasonUsage.set(entry.path, usage);
			}
		}

		const files: SeriesImageFile[] = [];
		for (const entry of entries) {
			if (!entry.isFile() || entry.name.startsWith('.')) {
				continue;
			}
			if (!SERVER.allowedImageExtensions.includes(path.extname(entry.name).toLowerCase())) {
				continue;
			}
			const reference = `${IMAGE_REFERENCE_PREFIX}${entry.name}`;
			let size: number;
			try {
				size = (await fs.stat(path.join(directory, entry.name))).size;
			} catch {
				continue;
			}
			const used = seriesImages.find((image) => image.path === reference);
			files.push({
				name: reference,
				size,
				usedBySeries: Boolean(used),
				seriesSort: used?.sort ?? null,
				usedBySeasons: seasonUsage.get(reference) ?? [],
			});
		}
		files.sort((a, b) => a.name.localeCompare(b.name));
		return files;
	}

	/**
	 * 读取 `.img/` 内的一张图片。
	 *
	 * 只接受 `isImageReference()` 通过的名字：同步写入与复用判断都走这里，
	 * 保证「传给文件系统的路径」始终是 `.img/` 的直接子文件。
	 */
	public async readImageFile(reference: string): Promise<Buffer | null> {
		if (!isImageReference(reference)) {
			return null;
		}
		try {
			return await fs.readFile(path.join(this.directory, reference));
		} catch {
			return null;
		}
	}

	/**
	 * 写入一张已校验的图片到 `.img/`，返回引用。
	 *
	 * 先写同目录的临时文件再 `rename`：中途失败不会留下半个文件，
	 * 而 `.img/` 里的临时文件以点开头，扫描与图片列表都会跳过它。
	 * 文件名由调用方给定且必须是 `.img/<名字>`，不接受远端文件名。
	 */
	public async writeImageFile(name: string, data: Buffer): Promise<string> {
		const reference = isImageReference(name) ? name : `${IMAGE_REFERENCE_PREFIX}${path.basename(name)}`;
		if (!isImageReference(reference)) {
			const message = '图片文件名无效';
			throw new ApiError(Status.Failed, message, message);
		}
		// 扩展名也在这里兜一次：调用方目前都按嗅探结果给名字，但这个方法一旦被别处复用，
		// 「.img/admin.php」就会变成可被图片接口下载的文件
		if (!SERVER.allowedImageExtensions.includes(path.extname(reference).toLowerCase())) {
			const message = '图片扩展名不被允许';
			throw new ApiError(Status.Failed, message, message);
		}
		const directory = path.join(this.directory, IMAGE_DIR_NAME);
		// `.img` 可能是指向库外的 Junction（用户手工换过、同步工具误建）：
		// 写之前按 realpath 复核，图片不能落到配置目录以外
		await assertWritableDirectory(directory);
		await fs.mkdir(directory, { recursive: true });
		// 写图片是最高频的图片入口：顺手把「不是隐藏目录」的旧数据补上属性
		await ensureHidden(directory);
		const target = path.join(this.directory, reference);
		const temporary = path.join(
			directory,
			`.download-${Date.now()}-${Math.random().toString(16).slice(2, 8)}.part`,
		);
		try {
			await fs.writeFile(temporary, data);
			await fs.rename(temporary, target);
		} catch (error) {
			await fs.rm(temporary, { force: true }).catch(() => {});
			throw error;
		}
		return reference;
	}

	/**
	 * 校验并返回 `.img/` 引用数组（去重保序）。
	 *
	 * 只接受系列目录下 `.img/` 的直接子文件：绝对路径、`../`、子目录、以及指向系列根目录的旧引用
	 * 一律无效。季图集也走这里，保证「一条引用规则、一处校验」。
	 */
	public async filterImageRefs(imageRefs: string[]) {
		// 先做纯字符串校验（格式、去重、扩展名）：不合法项永远无效，无需访问文件系统。
		const candidates: string[] = [];
		const seen = new Set<string>();
		for (const reference of imageRefs) {
			if (!isImageReference(reference) || seen.has(reference)) {
				continue;
			}
			if (!SERVER.allowedImageExtensions.includes(path.extname(reference).toLowerCase())) {
				continue;
			}
			seen.add(reference);
			candidates.push(reference);
		}
		if (!candidates.length) {
			return [];
		}

		// 一次 readdir 批量确认 `.img` 直接子项是否存在，替代逐条 access。
		// 目录项以列表为准（与 access 成功一致）；符号链接仍走 access，
		// 保持「链接目标存在才算存在、断链无效」的旧判定。
		let entries: Map<string, Dirent> | null = null;
		try {
			const list = await fs.readdir(path.join(this.directory, IMAGE_DIR_NAME), { withFileTypes: true });
			entries = new Map(list.map((entry) => [entry.name, entry]));
		} catch (error) {
			const code = (error as NodeJS.ErrnoException).code;
			if (code === 'ENOENT' || code === 'ENOTDIR') {
				return [];
			}
			// 权限等异常导致目录不可列：回落到逐条 access，保持与旧实现一致的判定。
			entries = null;
		}

		const filterImages: string[] = [];
		for (const reference of candidates) {
			if (entries) {
				const entry = entries.get(reference.slice(IMAGE_REFERENCE_PREFIX.length));
				if (!entry) {
					continue;
				}
				if (entry.isSymbolicLink() && !(await isFileExist(path.join(this.directory, reference)))) {
					continue;
				}
				filterImages.push(reference);
				continue;
			}
			if (!(await isFileExist(path.join(this.directory, reference)))) {
				continue;
			}
			filterImages.push(reference);
		}
		return filterImages;
	}

	public async updateSeasonSort(getTarget: () => Season | Promise<Season>, position: number) {
		// 目标季必须在队列内解析，否则并发请求会使用过期位置覆盖前一项的调整结果。
		const task = this.seasonSortQueue.then(async () => this.doUpdateSeasonSort(await getTarget(), position));
		this.seasonSortQueue = task.catch(() => {});
		return await task;
	}

	/**
	 * 按“移动到第 N 位”重排季顺序。
	 *
	 * 不能依赖新旧 sort 值做区间平移：历史数据的 sort 可能存在空洞或重复，
	 * 一旦客户端顺序与 sort 顺序不一致，`oldSort === newSort` 会让请求空转。
	 * 这里改为按当前 sort 推导顺序、移动目标项、再统一重编号，
	 * 并原地重排缓存数组，保证后续接口返回的顺序与落库顺序一致。
	 */
	private async doUpdateSeasonSort(target: Season, position: number) {
		const seasons = await this.seasons;
		if (!seasons.length) {
			return;
		}
		const entries = await Promise.all(seasons.map(async (season) => ({ season, sort: await season.sort })));
		entries.sort((a, b) => a.sort - b.sort);
		const ordered = entries.map((item) => item.season);
		const current = ordered.indexOf(target);
		if (current === -1) {
			return;
		}
		const next = Math.min(Math.max(1, position), ordered.length) - 1;
		if (next === current) {
			return;
		}
		ordered.splice(next, 0, ordered.splice(current, 1)[0]!);
		for (let index = 0; index < ordered.length; index++) {
			await ordered[index]!.rewriteSort(index + 1);
		}
		seasons.splice(0, seasons.length, ...ordered);
	}
	// endregion

	// region 系列数据初始化，包括检测目录，读取配置文件，解析目录信息
	/**
	 * 系列数据初始化，包括检测目录，读取配置文件，解析目录信息
	 */
	private async initialize(resolve: PromiseResolve<SeriesStore>, reject: PromiseReject) {
		// 一次 stat 同时判断存在与类型，授权复核并行执行，避免三次串行文件系统调用
		const [stats, directoryAllowed] = await Promise.all([
			fs.stat(this.directory).catch(() => null),
			Series.isAllowedDirectory(this.directory),
		]);
		if (!stats) {
			return reject(new Error(`系列目录 ${this.directory} 不存在`));
		}
		if (!stats.isDirectory()) {
			return reject(new Error(`系列目录 ${this.directory} 不是一个文件夹`));
		}
		if (!directoryAllowed) {
			return reject(new Error(`系列目录 ${this.directory} 不被允许访问`));
		}

		await this.library
			.read()
			.then(async (configs) => {
				resolve(await this.resolveSeriesConfig(configs));
			})
			.catch((error) => {
				reject(error instanceof Error ? error : new Error(`库文件 ${this.library.filePath} 数据初始化异常`));
			});
	}

	/**
	 * 重新读取库配置并刷新系列字段。
	 *
	 * 只失效字段与主季资料源，不调用 `invalidate()`：后者会立即另起一轮后台
	 * `Season.getAllSeasons()`，与调用方随后的 `refreshSeasons()` 并发重复扫描全部季和集。
	 */
	private async refreshConfig() {
		const configs = await this.library.read();
		await this.resolveSeriesConfig(configs);
		this.mainSourcePromise = void 0;
		super.invalidate();
	}

	/**
	 * 显式重扫季目录并把结果作为新的 `seasons` 缓存。
	 *
	 * 重扫过程已为缓存季重建 `episodePromise`、新季构造时也会启动集扫描，
	 * 调用方读取 `season.episodes` 即可等待同一轮扫描，不要再用显式 `getAllEpisodes()` 重扫。
	 */
	private refreshSeasons() {
		const seasons = Season.getAllSeasons(this);
		this.seasonPromise = seasons;
		return seasons;
	}

	private async resolveSeriesConfig(configs: SeriesStore[]) {
		const id = this.hashId;
		const name = this.seriesName;

		if (!configs.find((config) => config.id === id)) {
			// 新配置必须通过代理写入，否则不会标脏。v2 不写 `path`：绝对路径由库根派生。
			configs.push({
				id: id,
				name: name,
				title: name,
				images: [],
				date: [],
				types: [],
				mainSeasonId: '',
				mergedIds: [],
				mergedSeasonOrder: [],
				mergedImageOrder: [],
				status: 0,
				description: '',
				seasons: [],
			} satisfies SeriesStore);
		}

		const config = configs.find((config) => config.id === id)!;

		// 图片只做失效清理与排序，**不枚举 `.img` 新增引用**：绑定必须是显式的。
		// 自动登记会让「未绑定」这个状态永远不存在，选择器就分不出「已有图片」与「系列图集」。
		config.images = await this.resolveImageRefs(config.images);

		config.id = id;
		config.name = name;
		config.title = config.title || name;
		config.date = config.date || [];
		config.types = config.types || [];
		// 旧数据没有该字段：缺省即「没有主季」，读取层直接回落系列自身默认值，不需要补写。
		// 指针是否指向存在的季不由这里判断——悬空指针在投影层静默回落，避免扫描阶段改写用户配置。
		config.mainSeasonId = typeof config.mainSeasonId === 'string' ? config.mainSeasonId : '';
		// 旧数据没有该字段；规范化在扫描末尾统一处理悬空 id 与重复项。
		config.mergedIds = Array.isArray(config.mergedIds) ? config.mergedIds : [];
		// 合并组顺序同样允许缺省：缺失时按默认顺序（主系列在前、成员按 mergedIds）展示，
		// 不需要为历史数据补写一遍配置。
		config.mergedSeasonOrder = Array.isArray(config.mergedSeasonOrder) ? config.mergedSeasonOrder : [];
		config.mergedImageOrder = Array.isArray(config.mergedImageOrder) ? config.mergedImageOrder : [];
		config.status = config.status || 0;
		config.description = config.description || '';
		config.seasons = config.seasons || [];
		return config;
	}
	// endregion
}

/** 配置里的图片引用：必须是 `.img/` 的直接子文件，形如 `.img/cover.jpg` */
export function isImageReference(reference: unknown): reference is string {
	if (typeof reference !== 'string' || !reference.startsWith(IMAGE_REFERENCE_PREFIX)) {
		return false;
	}
	const name = reference.slice(IMAGE_REFERENCE_PREFIX.length);
	return Boolean(name) && !name.includes('/') && !name.includes('\\') && name !== '.' && name !== '..';
}
