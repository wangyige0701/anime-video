import path from 'node:path';
import fs from 'node:fs/promises';
import { isUndefined, createPromise, PromiseReject, PromiseResolve } from '@wang-yige/utils';
import type { Episode as IEpisode } from '~types/videos';
import type { EpisodeKind } from '~shared/episode-kind';
import { normalizeEpisodeKind } from '~shared/episode-kind';
import { parseEpisodeNumber } from '~shared/episode-number';
import type { Season } from './season';
import { Entity, type FieldReaders, type ServerToPromise } from './entity';

const SERVER = __APP_CONFIG__.server;

/**
 * 季构造时会自动启动集扫描，但首次列表请求（`/data/series`）只需要季摘要，不等待集扫描。
 *
 * 不限制并发时数百个季同时把目录枚举与逐集文件检查压进 libuv 线程池（默认 4 线程），
 * 后续季/集自身的初始化操作排在长队后面，磁盘随机读写也互相打断；限流后集扫描只占少量
 * 队列位置，加载期间仍会继续完成，不影响刷新/详情读取时的最终对账。
 */
const EPISODE_SCAN_CONCURRENCY = 4;
let activeEpisodeScans = 0;
interface WaitingEpisodeScan {
	season: Season;
	resume: () => void;
}
const waitingEpisodeScans: WaitingEpisodeScan[] = [];
// 正在执行的自动集扫描（按季计数，兼容同一季失效后重扫的并发情况）
const activeEpisodeScanSeasons = new Map<Season, number>();
// 读取方要求优先、但扫描尚未进入等待队列的季（季配置仍在解析中）
const prioritizedEpisodeScans = new WeakSet<Season>();

async function withEpisodeScanSlot<T>(season: Season, task: () => Promise<T>): Promise<T> {
	if (activeEpisodeScans >= EPISODE_SCAN_CONCURRENCY) {
		const prioritized = prioritizedEpisodeScans.delete(season);
		await new Promise<void>((resolve) => {
			const entry: WaitingEpisodeScan = { season, resume: resolve };
			// 详情页等待集结果时提过权的季放到队首：空出名额后下一轮立即执行它
			if (prioritized) {
				waitingEpisodeScans.unshift(entry);
			} else {
				waitingEpisodeScans.push(entry);
			}
		});
	} else {
		activeEpisodeScans++;
	}
	// 已开始执行即属于本轮，清掉排队期间残留的提权标记。
	prioritizedEpisodeScans.delete(season);
	activeEpisodeScanSeasons.set(season, (activeEpisodeScanSeasons.get(season) ?? 0) + 1);
	try {
		return await task();
	} finally {
		const remaining = (activeEpisodeScanSeasons.get(season) ?? 1) - 1;
		if (remaining > 0) {
			activeEpisodeScanSeasons.set(season, remaining);
		} else {
			activeEpisodeScanSeasons.delete(season);
		}
		const next = waitingEpisodeScans.shift();
		if (next) {
			// 直接移交名额，避免唤醒间隙被新调用插队后超过上限
			next.resume();
		} else {
			activeEpisodeScans--;
		}
	}
}

export class Episode extends Entity<IEpisode, IEpisode> implements ServerToPromise<IEpisode> {
	protected static cache: Map<string, Episode> = new Map();
	// 按季记录登记过的集 id：扫描回收只遍历本季的 key，不再每季都扫一遍全局 Episode.cache。
	private static readonly cacheIdsBySeason: WeakMap<Season, Set<string>> = new WeakMap();

	/** 对外 DTO 字段，顺序与 `getValue()` 的键顺序一致 */
	private static readonly VALUE_FIELDS = [
		'id',
		'sort',
		'episodeNumber',
		'episodeNumberEnd',
		'path',
		'extension',
		'title',
		'kind',
		'sourceId',
	] as const;

	public static async clearCache() {
		this.cache.clear();
	}

	public static async deleteCache(id: string) {
		if (!this.cache.has(id)) {
			return;
		}
		this.cache.delete(id);
	}

	/**
	 * 归一化合并集的结束集号：必须有起始集号、是有限数且严格大于起始值。
	 *
	 * 写入与读取各收口一次：写侧挡住非法区间，读侧兜住被手工改过的库文件，
	 * DTO 里不会出现「第 3-1 集」。
	 */
	private static normalizeNumberEnd(number: number | undefined, end: number | undefined) {
		return !isUndefined(number) && typeof end === 'number' && Number.isFinite(end) && end > number ? end : void 0;
	}

	public static async getAllEpisodes(season: Season) {
		return await Episode.scanEpisodes(season);
	}

	/**
	 * 季构造/失效时自动启动的集扫描。
	 *
	 * 只给自动派生入口限流：首次列表请求不等待集扫描，若数百个季同时把逐集检查压进
	 * libuv 线程池，季本身初始化会排在长队后面；显式调用 `getAllEpisodes()` 的刷新、
	 * 上传与单集查找保持原有立即扫描语义。
	 */
	public static async queueAutomaticScan(season: Season) {
		return await withEpisodeScanSlot(season, () => Episode.scanEpisodes(season));
	}

	/**
	 * 详情页等读取方在等待某季尚未完成的自动集扫描时，把这季提到最高优先级。
	 *
	 * - 正在执行：已经是本轮，无需处理；
	 * - 正在排队：移到队首，下一个空出的并发名额就执行它；
	 * - 尚未入队（季配置仍在解析）：记录标记，`queueAutomaticScan()` 入队时直接排最前。
	 * 已完成的扫描不会被重新触发，不会造成重复扫描。
	 */
	public static prioritizeAutomaticScan(season: Season) {
		const index = waitingEpisodeScans.findIndex((entry) => entry.season === season);
		if (index !== -1) {
			if (index > 0) {
				const [entry] = waitingEpisodeScans.splice(index, 1);
				waitingEpisodeScans.unshift(entry);
			}
			return;
		}
		if (activeEpisodeScanSeasons.has(season)) {
			return;
		}
		prioritizedEpisodeScans.add(season);
	}

	private static async scanEpisodes(season: Season) {
		const result = [] as Array<{ episode: Episode; sort: number }>;
		for (const entry of await fs.readdir(season.getDirectory(), { withFileTypes: true })) {
			const extension = path.extname(entry.name).toLowerCase();
			// 点开头的是临时/内部文件（`.upload-*.part`、`.replace-*.part`），不能登记为集。
			// 只有普通文件且扩展名在服务端白名单中时，才会作为可播放剧集登记。
			if (entry.name.startsWith('.') || !entry.isFile() || !SERVER.allowedVideoExtensions.includes(extension)) {
				continue;
			}
			const episode = new Episode(entry.name, season);
			await episode.getPromise();
			// 缓存的实例可能已持有派生值，初始化后统一重新派生一次。
			episode.invalidate();
			result.push({ episode, sort: await episode.sort });
		}
		result.sort((a, b) => a.sort - b.sort);

		const config = await season.getConfig();
		// 占位与文件同步：集号已经被文件覆盖的占位不再是「缺集」，扫描时顺手清掉。
		// 手工把文件拷进季目录、以及绑定流程之外的任何写入，都靠这一步收口。
		const covered = new Set<number>();
		for (const item of result) {
			const number = parseEpisodeNumber(item.episode.getEpisodeName());
			if (!isUndefined(number)) {
				covered.add(number);
			}
		}
		if (config.slots?.length && covered.size) {
			const kept = config.slots.filter((slot) => !covered.has(slot.number));
			if (kept.length !== config.slots.length) {
				config.slots = kept;
			}
		}

		// 移除不存在的视频实例
		const found = await Promise.all(
			result.map(async (item) => ({ episode: item.episode, id: await item.episode.id })),
		);
		const ids = new Set(found.map((item) => item.id));
		const episodes = config.episodes || [];
		for (let i = episodes.length - 1; i >= 0; i--) {
			const episode = episodes[i];
			if (!ids.has(episode.id)) {
				episodes.splice(i, 1);
			}
		}

		/*
		 * `sort` 是连续的季内显示位置，必须始终为 1..N。
		 *
		 * 新登记的集按「当前最大 sort + 1」追加；旧文件被删掉或改名后，剩下的配置
		 * 仍带着后面的序号。不重编号的话，整季会从 13 这类中间值开始显示（没有集号
		 * 的行按位置显示季内序号），新集也会继续往上累加。清理完不存在的条目后按
		 * 原有顺序重排，并通过缓存实例的 `rewriteSort()` 写回，顺带失效字段缓存，
		 * 保证同一轮扫描返回的 DTO 已经带上新序号。
		 */
		const episodeById = new Map(found.map((item) => [item.id, item.episode]));
		const ordered = [...episodes].sort((a, b) => a.sort - b.sort);
		for (let index = 0; index < ordered.length; index++) {
			const entry = ordered[index]!;
			const sort = index + 1;
			if (entry.sort === sort) {
				continue;
			}
			const episode = episodeById.get(entry.id);
			if (episode) {
				await episode.rewriteSort(sort);
			} else {
				entry.sort = sort;
			}
		}
		episodes.splice(0, episodes.length, ...ordered);

		// 扫描循环内部保持防抖合并写盘：逐集扫描 flush 会让同一库文件反复整份重写。
		await season.getSeries().waitDataSave({ flush: false });
		// 删除文件后同步回收对应的内存实例，避免旧 ID 命中已失效缓存。
		// 只遍历本季登记过的 id，不再为每一季都扫一遍全局 Episode.cache。
		const cachedIds = Episode.cacheIdsBySeason.get(season);
		if (cachedIds) {
			for (const id of [...cachedIds]) {
				if (!ids.has(id)) {
					await this.deleteCache(id);
				}
			}
		}

		return ordered.map((entry) => episodeById.get(entry.id)).filter((episode): episode is Episode => !!episode);
	}

	private episodeName!: string;
	private directory!: string;
	private hashId!: string;

	/**
	 * 配置中的 `path` 只是集文件名，对外必须是绝对路径。
	 * 该映射必须留在字段定义里，`getValue()` 通过 `collect()` 取值时才会生效。
	 */
	protected readonly readers: FieldReaders<IEpisode, IEpisode> = {
		path: (store) => path.join(this.season.getDirectory(), store.path),
	};

	constructor(
		episodeName: string,
		private season: Season,
	) {
		const directory = path.join(season.getDirectory(), episodeName);
		// id 由「库前缀 + 系列/季/文件名」派生，与盘符、挂载点无关。
		const id = season.makeId(episodeName);
		if (Episode.cache.has(id)) {
			return Episode.cache.get(id)!;
		}

		super();

		Episode.cache.set(id, this);
		let cachedIds = Episode.cacheIdsBySeason.get(season);
		if (!cachedIds) {
			cachedIds = new Set();
			Episode.cacheIdsBySeason.set(season, cachedIds);
		}
		cachedIds.add(id);

		this.episodeName = episodeName;
		this.directory = directory;
		this.hashId = id;

		const { resolve, reject, promise } = createPromise<IEpisode>();
		this.store = promise;
		const fail: PromiseReject = (error) => {
			// 失败实例不保留在缓存中，后续修复文件后可正常重新初始化。
			Episode.cache.delete(id);
			reject(error);
		};

		this.initialize(resolve, fail).catch(fail);
	}

	/**
	 * 获取视频集信息
	 */
	public async getValue(): Promise<IEpisode> {
		return { ...(await this.collect(Episode.VALUE_FIELDS)) };
	}

	public toJSON() {
		const seriesName = this.getSeason().getSeries().getSeriesName();
		const seasonName = this.getSeason().getSeasonName();
		return `[episode ${seriesName} / ${seasonName} / ${this.episodeName}]`;
	}

	public getEpisodeName() {
		return this.episodeName;
	}

	public getSeason() {
		return this.season;
	}

	public async waitDataSave(options?: { flush?: boolean }) {
		return await this.getSeason().waitDataSave(options);
	}

	public getDirectory() {
		return this.directory;
	}

	public getConfig() {
		return this.store;
	}

	public getPromise() {
		return this.store;
	}

	// region 属性代理
	public get id() {
		return this.field('id');
	}

	public get sort() {
		return this.field('sort');
	}

	public get episodeNumber() {
		return this.field('episodeNumber');
	}

	/** 合并集覆盖到的最后一集；缺省表示这个文件只有一集 */
	public get episodeNumberEnd() {
		return this.field('episodeNumberEnd');
	}

	public get path() {
		return this.field('path');
	}

	public get extension() {
		return this.field('extension');
	}

	public get title() {
		return this.field('title');
	}

	public get kind() {
		return this.field('kind');
	}

	/** 片源标识（`mikan:<infohash>` / `upload` / 空串）；只用于追溯与换源去重，不参与播放 */
	public get sourceId() {
		return this.field('sourceId');
	}
	// endregion

	// region 更新集数据
	public async updateSort(sort: number) {
		await this.store;
		await this.season.updateEpisodeSort(() => this, Math.max(1, sort));
		this.invalidate();
	}

	/**
	 * 更新排序时，由 Season 调用，重新派生排序字段
	 */
	public async rewriteSort(sort: number) {
		await this.write('sort', sort);
	}

	/**
	 * 集数数字与位置排序分开保存；清空后回退到索引。
	 *
	 * `end` 是合并集的结束集号，只有同步 Bangumi 会传。手动改集号不传它，
	 * 于是区间在整个字段上被一并清掉——手动输入的是单值，留着旧区间会拼出「5-3」。
	 */
	public async rewriteEpisodeNumber(number: number | undefined, end?: number) {
		await this.write('episodeNumber', number);
		await this.write('episodeNumberEnd', Episode.normalizeNumberEnd(number, end));
	}

	/** 更新集标题；空标题（含纯空白）恢复默认标题，即文件名去掉扩展名 */
	public async updateTitle(title: string) {
		const fallback = path.basename(this.episodeName, path.extname(this.episodeName));
		await this.write('title', title.trim() || fallback);
	}

	/**
	 * 更新集类型标记（正片 / 特别篇 / OVA / OAD / 自定义）。
	 *
	 * 只影响标注与同步时的分类，不参与排序：集在季里的位置始终由文件名顺序决定。
	 */
	public async updateKind(kind: EpisodeKind) {
		await this.write('kind', normalizeEpisodeKind(kind));
	}

	/** 写入片源标识；换源成功后补一个追溯字段，集 id、路径、标题都不变 */
	public async updateSourceId(sourceId: string) {
		await this.write('sourceId', sourceId.trim());
	}
	// endregion

	private async initialize(resolve: PromiseResolve<IEpisode>, reject: PromiseReject) {
		// 一次 stat 同时判断存在与类型，授权复核并行执行，避免三次串行文件系统调用
		const [stats, fileAllowed] = await Promise.all([
			fs.stat(this.directory).catch(() => null),
			Episode.isAllowedDirectory(this.directory),
		]);
		if (!stats) {
			return reject(new Error(`集文件 ${this.directory} 不存在`));
		}
		if (stats.isDirectory()) {
			return reject(new Error(`集文件 ${this.directory} 不是一个文件`));
		}
		if (!fileAllowed) {
			return reject(new Error(`集文件 ${this.directory} 不被允许访问`));
		}

		// 获取配置文件数据中的集数组数据
		const configs = (await this.season.getConfig()).episodes;

		this.resolveEpisodeConfig(configs, resolve);
	}

	private resolveEpisodeConfig(configs: IEpisode[], resolve: PromiseResolve<IEpisode>) {
		const id = this.hashId;
		const sort = Math.max(0, ...configs.map((item) => item.sort)) + 1;
		const extension = path.extname(this.directory);
		const fileName = path.basename(this.directory, extension);
		const baseName = path.basename(this.directory);
		if (!configs.find((config) => config.id === id)) {
			configs.push({
				id: id,
				sort: sort,
				path: baseName,
				extension: extension,
				title: fileName,
				kind: 'main',
				sourceId: '',
			});
		}
		const config = configs.find((config) => config.id === id)!;
		config.id = id;
		config.sort = config.sort || sort;
		config.episodeNumber =
			typeof config.episodeNumber === 'number' &&
			Number.isFinite(config.episodeNumber) &&
			config.episodeNumber >= 0
				? config.episodeNumber
				: void 0;
		config.episodeNumberEnd = Episode.normalizeNumberEnd(config.episodeNumber, config.episodeNumberEnd);
		config.path = baseName;
		config.extension = extension;
		config.title = config.title || fileName;
		// 历史配置没有 kind 或存的是未知值，都归一成无标记（正片），避免 DTO 漏字段
		config.kind = normalizeEpisodeKind(config.kind);
		// 旧数据没有该字段；读到空串即「来源未知」，不需要迁移。
		config.sourceId = typeof config.sourceId === 'string' ? config.sourceId : '';
		resolve(config);
	}
}
