import path from 'node:path';
import fs from 'node:fs/promises';
import { createPromise, PromiseReject, PromiseResolve } from '@wang-yige/utils';
import type { Series as ISeries, SeriesImagesStoreStruct, SeriesIndexItem, SeriesStoreStruct } from '~types/videos';
import { Status } from '~shared/http-status';
import { ApiError } from '~server/src/error';
import { NotFoundError } from '~server/src/error/notFound';
import { isDirectory, isFileExist } from '~server/src/utils/fs';
import { normalizeMergeGroups } from '~server/src/utils/merge-groups';
import { applyExplicitOrder } from '~shared/series-order';
import { Season } from './season';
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
		'mergedIds',
		'mergedSeasonOrder',
		'mergedImageOrder',
		'status',
	] as const;

	public static async clearCache() {
		for (const [_key, series] of this.cache) {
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
		const directories = await this.getDirectories();
		// 库文件只在启动与目录变更后加载；这里补一次幂等加载，保证运行期新增的根目录立即可用。
		await LibraryRoot.loadAll(directories);
		const result: Series[] = [];
		for (const directory of directories) {
			if (!(await isFileExist(directory)) || !(await isDirectory(directory))) {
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
			await library.save();
			// 磁盘中已删除的目录不能继续由静态缓存返回。
			for (const [id, cached] of this.cache) {
				if (path.dirname(cached.getDirectory()) === path.resolve(directory) && !ids.has(id)) {
					await this.deleteCache(id);
				}
			}

			result.push(...temp);
		}

		this.isIndexed = true;
		// 扫描是全量视角，只有这里能判断合并关系是否还指向存在的系列。
		await Series.normalizeMergeRelations(result);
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
			for (const season of await Season.getAllSeasons(series)) {
				await Episode.getAllEpisodes(season);
			}
		}
		await Promise.all([...libraries].map((library) => library.save()));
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
				const episodes = await Episode.getAllEpisodes(season);
				for (const episode of episodes) {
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
	 * 等待数据保存完成
	 */
	public async waitDataSave() {
		return await this.library.save();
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
	// endregion

	/** 配置被原地改写后，系列字段与季关系都需要重新派生 */
	protected invalidate() {
		// 关系 Promise 与字段缓存一起失效，并按构造时的时机重新开始扫描。
		this.seasonPromise = this.store.then(() => Season.getAllSeasons(this));
		// 字段缓存由基类按 key 管理。
		super.invalidate();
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
	 * 更新视频系列图片，可以用来更新排序
	 *
	 * @param imageNames 图片名称数组，仅更新位于当前系列目录下的图片，不要传绝对路径
	 */
	public async updateImages(imageNames: string[]) {
		const filterImages = await this.filterImageNames(imageNames);
		if (!filterImages.length) {
			return;
		}
		await this.write(
			'images',
			filterImages.map((image, index) => {
				return { path: path.basename(image), sort: index + 1 } satisfies SeriesImagesStoreStruct[number];
			}),
		);
	}

	/**
	 * 向视频系列中添加图片数据
	 *
	 * @param imageNames 图片名称数组，仅添加位于当前系列目录下的图片，不要传绝对路径
	 */
	public async addImages(imageNames: string[]) {
		if (!imageNames.length) {
			return;
		}
		const filterImages = await this.filterImageNames(imageNames);
		if (!filterImages.length) {
			return;
		}
		await this.mutate('images', (images) => {
			// 追加语义要幂等：已存在的图片不重复写入，批次内的同名项也只保留一个。
			const names = new Set(images.map((image) => image.path));
			const append = [] as string[];
			for (const image of filterImages) {
				const name = path.basename(image);
				if (names.has(name)) {
					continue;
				}
				names.add(name);
				append.push(name);
			}
			if (!append.length) {
				return;
			}
			const maxSort = Math.max(1, ...images.map((image) => image.sort));
			images.push(
				...append.map((name, index) => {
					return { path: name, sort: maxSort + index + 1 } satisfies SeriesImagesStoreStruct[number];
				}),
			);
		});
	}

	/**
	 * 从视频系列中移除指定图片
	 *
	 * @param imageNames 图片名称数组，仅删除位于当前系列目录下的图片，不要传绝对路径
	 */
	public async removeImages(imageNames: string[]) {
		if (!imageNames.length) {
			return;
		}
		const filterImages = imageNames.filter((image) => image).map((image) => path.basename(image));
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
	}

	/** 按给定数组覆盖成员列表，用于脱离与规范化写回 */
	public async updateMergedIds(ids: string[]) {
		const next = ids.filter((id, index) => id && id !== this.hashId && ids.indexOf(id) === index);
		await this.write('mergedIds', next);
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
	 * 按前端提交的完整顺序重写合并组的图片顺序。
	 *
	 * 与季顺序同理，但图片的键是**绝对路径**（与 `images` 同一形式）：同一张图在不同
	 * 系列目录下可能同名，路径才能唯一定位。不属于合并组或已从磁盘删除的路径直接跳过，
	 * 因为界面传来的可能是外部删除文件之前的旧快照。
	 *
	 * @returns 落库后的完整顺序
	 */
	public async updateMergedImageOrder(images: string[]) {
		const group = await this.getMergeGroup();
		const pool: Array<{ series: Series; path: string }> = [];
		for (const series of group) {
			for (const image of await series.images) {
				pool.push({ series, path: image });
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
		const order = ordered.map((item) => item.path);
		// 落盘用图序键 `<idPrefix>/<相对路径>`：换机器不失效。只有真正的合并组才需要显式顺序，
		// 脱离到只剩自己时清空，避免残留指向成员的键。
		await this.write('mergedImageOrder', group.length > 1 ? this.library.encodeImageOrder(order) : []);
		for (const series of group) {
			const own = ordered.filter((item) => item.series === series).map((item) => item.path);
			await series.write(
				'images',
				own.map((image, index) => ({ path: path.basename(image), sort: index + 1 })),
			);
		}
		// 成员可能在别的根目录下，各自的库文件必须全部落盘后才算成功
		await Promise.all(group.map((series) => series.waitDataSave()));
		return order;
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
		const seasonIds = new Set(await Promise.all((await member.seasons).map((season) => season.id)));
		const imagePaths = new Set((await member.images).map((image) => path.resolve(image)));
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
	 * 过滤掉不存在、非图片或不在当前系列目录下的图片名称。
	 */
	private async filterImageNames(imageNames: string[]) {
		const filterImages = [] as string[];
		for (const image of imageNames) {
			if (!image) {
				continue;
			}
			const imagePath = path.join(this.directory, image);
			if (!(await isFileExist(imagePath))) {
				continue;
			}
			const extension = path.extname(imagePath);
			if (!SERVER.allowedImageExtensions.includes(extension)) {
				continue;
			}
			filterImages.push(image);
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
		// 三个校验都是独立的文件系统调用，并行执行可少掉两次串行等待
		const [directoryExists, directoryIsDirectory, directoryAllowed] = await Promise.all([
			isFileExist(this.directory),
			isDirectory(this.directory),
			Series.isAllowedDirectory(this.directory),
		]);
		if (!directoryExists) {
			return reject(new Error(`系列目录 ${this.directory} 不存在`));
		}
		if (!directoryIsDirectory) {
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

	private async refreshConfig() {
		const configs = await this.library.read();
		await this.resolveSeriesConfig(configs);
		this.invalidate();
	}

	private async resolveSeriesConfig(configs: SeriesStore[]) {
		const id = this.hashId;
		const name = path.basename(this.directory);
		const images = [] as SeriesImagesStoreStruct;

		// 图片目录扫描同样复用 Dirent，目录和普通文件无需重复查询文件状态。
		for (const entry of await fs.readdir(this.directory, { withFileTypes: true })) {
			const filePath = path.join(this.directory, entry.name);
			if (entry.isDirectory() || (entry.isSymbolicLink() && (await isDirectory(filePath)))) {
				continue;
			}
			const extension = path.extname(filePath);
			if (!SERVER.allowedImageExtensions.includes(extension)) {
				continue;
			}
			images.push({ path: entry.name, sort: images.length + 1 });
		}

		if (!configs.find((config) => config.id === id)) {
			// 新配置必须通过代理写入，否则不会标脏。v2 不写 `path`：绝对路径由库根派生。
			configs.push({
				id: id,
				name: name,
				title: name,
				images: images,
				date: [],
				types: [],
				mergedIds: [],
				mergedSeasonOrder: [],
				mergedImageOrder: [],
				status: 0,
				description: '',
				seasons: [],
			} satisfies SeriesStore);
		}

		const config = configs.find((config) => config.id === id)!;

		// 图片重排序
		const oldImages = config.images || [];
		let maxSort = Math.max(0, ...oldImages.map((image) => image.sort));
		for (const image of images) {
			const oldImage = oldImages.find((item) => item.path === image.path);
			image.sort = oldImage ? oldImage.sort : ++maxSort;
		}

		config.id = id;
		config.name = name;
		config.title = config.title || name;
		config.images = images;
		config.date = config.date || [];
		config.types = config.types || [];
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
