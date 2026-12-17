import path from 'node:path';
import fs from 'node:fs/promises';
import { isUndefined, createPromise, PromiseReject, PromiseResolve } from '@wang-yige/utils';
import type { Season as ISeason, SeasonIndexItem, SeasonSlot, SeasonStoreStruct } from '~types/videos';
import { Status } from '~shared/http-status';
import type { EpisodeKind } from '~shared/episode-kind';
import { ApiError } from '~server/src/error';
import { normalizeHostSeasonId, normalizeSubjectIds } from '~shared/season-entry';
import type { SeriesImagesStoreStruct } from '~types/videos';
import type { Series } from './series';
import { notifyMainSeasonHolders } from './main-season-hold';
import { isDirectory } from '~server/src/utils/fs';
import { Episode } from './episode';
import { insertEpisodeNumbers } from './episode-number-order';
import { Entity, type FieldReaders, type ServerToPromise } from './entity';

type SeasonValue = Omit<ISeason, 'episodes'>;
type SeasonStore = SeasonStoreStruct;

/** `updateProfile()` 接受的字段集合：全部可选，只写传入项 */
export interface SeasonProfilePatch {
	title?: string;
	description?: string;
	date?: { year?: number; month?: number } | null;
	types?: number[];
	status?: number;
	subjectIds?: number[];
}

/**
 * 一条待补的占位（来自 Bangumi 剧集，`number` 是季内集号）。
 *
 * 独立于 `SeasonSlot`：占位的 id 由集号派生，调用方只需要给「第几集、叫什么」。
 */
export interface SeasonSlotInput {
	number: number;
	title: string;
	kind: EpisodeKind;
}

export class Season extends Entity<SeasonStore, SeasonValue> implements ServerToPromise<SeasonValue> {
	protected static cache: Map<string, Season> = new Map();
	// 按系列记录登记过的季 id：扫描回收只遍历本系列的 key，不再每个系列都扫一遍全局 Season.cache。
	private static readonly cacheIdsBySeries: WeakMap<Series, Set<string>> = new WeakMap();

	/** 对外 DTO 字段，顺序与 `getValue()` 的键顺序一致（`episodes` 由 `getValue()` 追加在末尾） */
	private static readonly VALUE_FIELDS = [
		'id',
		'sort',
		'path',
		'title',
		'description',
		'date',
		'types',
		'status',
		'images',
		'subjectIds',
		'asEntry',
		'hostSeasonId',
		'seriesId',
		'slots',
	] as const;

	/** 列表摘要字段：与 DTO 同形，只额外补 `cover` / `imageCount` / `seriesTitle` */
	private static readonly INDEX_FIELDS = [
		'id',
		'sort',
		'title',
		'description',
		'date',
		'types',
		'status',
		'subjectIds',
		'asEntry',
		'hostSeasonId',
	] as const;

	public static async clearCache() {
		for (const [_key, season] of this.cache) {
			const episodes = await season.episodes;
			for (const episode of episodes) {
				await Episode.clearCache();
			}
		}
		this.cache.clear();
	}

	public static async deleteCache(id: string) {
		if (!this.cache.has(id)) {
			return;
		}
		const season = this.cache.get(id)!;
		// 循环移除季目录下的其它缓存
		const episodes = await season.episodes;
		for (const episode of episodes) {
			await Episode.deleteCache(await episode.id);
		}
		this.cache.delete(id);
	}

	/**
	 * 获取所有视频实例
	 * @param series 视频系列实例
	 */
	public static async getAllSeasons(series: Series) {
		const result = [] as Array<{ season: Season; sort: number }>;
		// 普通目录项由 readdir 直接判别类型，符号链接才需要额外 stat 以兼容旧行为。
		for (const entry of await fs.readdir(series.getDirectory(), { withFileTypes: true })) {
			// 点开头的是内部数据：`.img`（图片库）、`.data`（库文件）都不能变成季。
			// 这是最容易漏、后果最直接的一处：漏了会在详情页多出一个「季」，里面全是图片或 JSON。
			if (entry.name.startsWith('.')) {
				continue;
			}
			const entryPath = path.join(series.getDirectory(), entry.name);
			if (!entry.isDirectory() && !(entry.isSymbolicLink() && (await isDirectory(entryPath)))) {
				continue;
			}
			const id = series.makeId(entry.name);
			// 命中已有实例才需要重新派生字段；新建实例的构造函数已经按同一时机启动季扫描，
			// 这里再 invalidate() 会把 episodePromise 重置成第二次全量集扫描（readdir 与逐集检查翻倍）。
			const cached = Season.cache.has(id);
			const season = new Season(entry.name, series);
			await season.getPromise();
			if (cached) {
				season.invalidate();
			}
			result.push({ season, sort: await season.sort });
		}

		result.sort((a, b) => a.sort - b.sort);

		// 移除不存在的季实例
		const ids = new Set(await Promise.all(result.map((item) => item.season.id)));
		const seasons = (await series.getConfig()).seasons; // 配置文件中读取的季数据
		for (let i = seasons.length - 1; i >= 0; i--) {
			const season = seasons[i];
			if (!ids.has(season.id)) {
				seasons.splice(i, 1);
			}
		}
		// 扫描循环内部保持防抖合并写盘：逐季 flush 会让同一库文件反复整份重写。
		await series.waitDataSave({ flush: false });
		// 刷新后回收已删除目录的季及其剧集缓存：只遍历本系列登记过的 id，
		// 不再为每个系列都扫一遍全局 Season.cache。
		const cachedIds = Season.cacheIdsBySeries.get(series);
		if (cachedIds) {
			for (const id of [...cachedIds]) {
				if (!ids.has(id)) {
					await this.deleteCache(id);
				}
			}
		}

		return result.map((item) => item.season) as Season[];
	}

	private seasonName!: string;
	private directory!: string;
	private hashId!: string;
	private episodeSortQueue: Promise<void> = Promise.resolve();
	private episodePromise?: Promise<Episode[]>;
	// 自动集扫描是否已有结果（成功或失败）；详情读取只对未完成的扫描提权。
	private episodeScanSettled = false;
	// 当前有效的自动集扫描轮次：旧扫描被 invalidate 替换后完成时不能改写新一轮的状态。
	private episodeScanGeneration = 0;

	/**
	 * 配置中的 `path` 只是季目录名，对外必须是绝对路径。
	 * 该映射必须留在字段定义里，`getValue()` 通过 `collect()` 取值时才会生效。
	 */
	protected readonly readers: FieldReaders<SeasonStore, SeasonValue> = {
		path: (store) => path.resolve(this.series.getDirectory(), store.path),
		// 配置存引用名 + 排序，对外统一是排序后的绝对路径。
		images: (store) =>
			store.images
				.slice()
				.sort((a, b) => a.sort - b.sort)
				.map((image) => path.join(this.series.getDirectory(), image.path)),
		// DTO-only：季详情页需要它做面包屑与回落，存储结构本来就嵌套在系列里。
		seriesId: () => this.series.getSeriesId(),
	};

	/**
	 * @param seasonDirectory 季目录名
	 * @param seasons 当前系列下的所有季数据，用来进行过滤判断
	 * @returns
	 */
	constructor(
		seasonName: string,
		private series: Series,
	) {
		const directory = path.join(series.getDirectory(), seasonName);
		// id 由「库前缀 + 系列目录名/季目录名」派生，与盘符、挂载点无关。
		const id = series.makeId(seasonName);
		if (Season.cache.has(id)) {
			return Season.cache.get(id)!;
		}

		super();

		Season.cache.set(id, this);
		let cachedIds = Season.cacheIdsBySeries.get(series);
		if (!cachedIds) {
			cachedIds = new Set();
			Season.cacheIdsBySeries.set(series, cachedIds);
		}
		cachedIds.add(id);

		this.seasonName = seasonName;
		this.directory = directory;
		this.hashId = id;

		const { resolve, reject, promise } = createPromise<SeasonStore>();
		this.store = promise;
		// 集关系在构造时即开始派生（与原 registerEpisodes 的时机一致），
		// 缓存回收等清理路径读取的是已完成或进行中的扫描结果。
		this.episodePromise = this.startEpisodeScan(promise);
		const fail: PromiseReject = (error) => {
			// 避免构造失败的季占据同一 ID 的缓存位置。
			Season.cache.delete(id);
			reject(error);
		};

		this.initialize(resolve, fail).catch(fail);
	}

	/**
	 * 获取视频季信息，包含视频集信息
	 */
	public async getValue(): Promise<ISeason> {
		const [value, episodes] = await Promise.all([
			this.collect(Season.VALUE_FIELDS),
			this.episodes.then((episodes) => Promise.all(episodes.map((episode) => episode.getValue()))),
		]);
		return { ...value, episodes };
	}

	public async getValueOmitEpisodes() {
		return await this.collect(Season.VALUE_FIELDS);
	}

	/**
	 * 列表接口用的季摘要。
	 *
	 * 不递归 episodes、不展开整个图集：只带首图与张数，避免首屏 JSON 随季数放大。
	 * `seriesTitle` 供季卡片标注所属系列（成员系列的季也能标出主系列）。
	 */
	public async getValueForIndex(): Promise<SeasonIndexItem> {
		const value = await this.collect(Season.INDEX_FIELDS);
		const [images, seriesTitle] = await Promise.all([this.images, this.series.title]);
		return {
			...value,
			seriesId: this.series.getSeriesId(),
			seriesTitle,
			cover: images[0] ?? '',
			imageCount: images.length,
		};
	}

	public toJSON() {
		const seriesName = this.getSeries().getSeriesName();
		return `[season ${seriesName} / ${this.seasonName}]`;
	}

	public getSeasonName() {
		return this.seasonName;
	}

	public getSeries() {
		return this.series;
	}

	/** 由季目录名继续拼接集文件名，得到库内相对路径并生成 id */
	public makeId(...segments: string[]) {
		return this.series.makeId(this.seasonName, ...segments);
	}

	public async waitDataSave(options?: { flush?: boolean }) {
		return await this.getSeries().waitDataSave(options);
	}

	/**
	 * 获取季目录绝对路径
	 */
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

	public get path() {
		return this.field('path');
	}

	public get title() {
		return this.field('title');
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

	public get status() {
		return this.field('status');
	}

	/** 季图集，按 sort 排列的绝对路径；首张即首页季卡片封面 */
	public get images() {
		return this.field('images');
	}

	/** 绑定的 Bangumi 条目 id（有序，首个为主条目） */
	public get subjectIds() {
		return this.field('subjectIds');
	}

	/** 是否作为独立条目展示；缺省派生已在 `resolveSeasonConfig()` 完成 */
	public get asEntry() {
		return this.field('asEntry');
	}

	/** 未独立时并入的目标季 id，空串表示并入系列 */
	public get hostSeasonId() {
		return this.field('hostSeasonId');
	}

	/** 所属系列 id（DTO-only，由父系列派生） */
	public get seriesId() {
		return this.field('seriesId');
	}

	public get episodes() {
		if (!this.episodePromise) {
			this.episodePromise = this.startEpisodeScan(this.store);
		}
		// 详情等读取方真正需要集结果时，把仍在排队/尚未入队的本季扫描提到最高优先级。
		if (!this.episodeScanSettled) {
			Episode.prioritizeAutomaticScan(this);
		}
		return this.episodePromise;
	}

	/**
	 * 启动一轮自动集扫描并维护完成标记。
	 *
	 * 失败也要置为已结束：等待方会收到 rejection，之后不应再把本季当作「尚有扫描在排队」
	 * 反复提权；需要重扫时由 `invalidate()` 重置标记并启动新一轮。
	 */
	private startEpisodeScan(store: Promise<SeasonStore>) {
		this.episodeScanSettled = false;
		const generation = ++this.episodeScanGeneration;
		return store
			.then(() => Episode.queueAutomaticScan(this))
			.then(
				(episodes) => {
					if (this.episodeScanGeneration === generation) {
						this.episodeScanSettled = true;
					}
					return episodes;
				},
				(error: unknown) => {
					if (this.episodeScanGeneration === generation) {
						this.episodeScanSettled = true;
					}
					throw error;
				},
			);
	}

	/** 空集占位（DTO 字段，按集号升序） */
	public get slots() {
		return this.field('slots');
	}
	// endregion

	/** 配置被原地改写后，季字段与集关系都需要重新派生 */
	protected invalidate() {
		// 关系 Promise 与字段缓存一起失效，并按构造时的时机重新开始扫描。
		this.episodePromise = this.startEpisodeScan(this.store);
		// 字段缓存由基类按 key 管理。
		super.invalidate();
	}

	/**
	 * 季字段写入后同步让父系列的投影字段失效。
	 *
	 * 系列的标题/简介/日期/类型/状态是主季的投影，配置对象是同一个引用，所以季写完后
	 * 值立刻是新的，但系列的字段缓存还留着旧 Promise。写入口全部收敛在基类的
	 * `write()` / `mutate()`，因此这里挂一次即可覆盖标题、简介、日期、类型、状态与绑定。
	 */
	protected async write<K extends keyof SeasonStore & keyof SeasonValue>(key: K, value: SeasonStore[K]) {
		await super.write(key, value);
		await this.notifyProfileChanged();
	}

	protected async mutate<K extends keyof SeasonStore & keyof SeasonValue>(
		key: K,
		updater: (value: SeasonStore[K]) => void,
	) {
		await super.mutate(key, updater);
		await this.notifyProfileChanged();
	}

	/**
	 * 季配置被改写后，让所有拿它当展示来源的系列重新派生投影字段。
	 *
	 * 两处都要通知：它自己的父系列（指针在本系列内），以及**合并组里把它当主季的主系列**
	 * （指针在另一个系列上）。后者是跨系列才出现的，靠 `main-season-hold` 的登记表反查——
	 * `Season` 只有 `this.series`，没有「谁把我当主季」这层关系。
	 */
	private async notifyProfileChanged() {
		this.series.invalidateProfile();
		notifyMainSeasonHolders(await this.id);
	}

	// region 更新季数据
	/**
	 * 更新排序，通过调用 Series 中的方法将所有季的排序更新为新的排序
	 */
	public async updateSort(sort: number) {
		await this.store;
		await this.series.updateSeasonSort(() => this, Math.max(1, sort));
	}

	/**
	 * 更新排序时，由 Series 调用，重新派生排序字段
	 */
	public async rewriteSort(sort: number) {
		await this.write('sort', sort);
	}

	/**
	 * 季图集的有效记录（引用名 + sort，按 sort 升序）。
	 *
	 * 图片库列表接口用它标注「哪些季引用了这张图、排第几」，不经过绝对路径转换。
	 */
	public async imageEntries() {
		const store = await this.store;
		return store.images
			.slice()
			.sort((a, b) => a.sort - b.sort)
			.map((image) => ({ path: image.path, sort: image.sort }));
	}

	/**
	 * 覆盖季图集（入参即最终集合与顺序，引用形如 `.img/x.jpg`）。
	 *
	 * 与系列图集的「过滤不存在项」不同：这里**整次拒绝**任何不存在或不在本系列 `.img` 内的引用。
	 * 季图集如果静默丢项，用户在面板里排好的顺序会莫名少图。空数组是合法的解绑。
	 */
	public async updateImages(imageRefs: string[]) {
		const unique = [...new Set(imageRefs)];
		const valid = await this.series.filterImageRefs(unique);
		if (valid.length !== unique.length) {
			const message = '图片引用不存在或不在本系列的 .img 内';
			throw new ApiError(Status.Failed, message, message);
		}
		await this.writeImageOrder(unique);
	}

	/** 按给定引用顺序覆盖季图集（内部使用：统一图序回写子序时不再重复校验） */
	public async writeImageOrder(imageRefs: string[]) {
		await this.write(
			'images',
			imageRefs.map((reference, index) => ({ path: reference, sort: index + 1 })),
		);
	}

	/** 更新季标题；空标题（含纯空白）恢复默认标题，即季目录名 */
	public async updateTitle(title: string) {
		await this.write('title', title.trim() || this.seasonName);
	}

	/**
	 * 覆盖季资料（字段全部可选，只写传入项）。
	 *
	 * 一次提交多个字段，因为同步确认页是一次原子写入，拆成多个请求会出现「写了一半」的中间态。
	 * - `title` 空串 = 回落季目录名（与 `updateTitle()` 同一规则）；
	 * - `date` 传 `null` = 清除，传对象 = 写入该年月；
	 * - `subjectIds` 与读取层同一套归一化（正整数、去重保序）。
	 *
	 * 图集不在这里写：`updateImages()` 是单独入口，避免两条写路径、两套校验。
	 */
	public async updateProfile(patch: SeasonProfilePatch) {
		if (!isUndefined(patch.title)) {
			await this.write('title', patch.title.trim() || this.seasonName);
		}
		if (!isUndefined(patch.description)) {
			await this.write('description', patch.description);
		}
		if (!isUndefined(patch.date)) {
			await this.write('date', patch.date ? [patch.date.year, patch.date.month] : []);
		}
		if (!isUndefined(patch.types)) {
			await this.write('types', [...new Set(patch.types)]);
		}
		if (!isUndefined(patch.status)) {
			await this.write('status', patch.status);
		}
		if (!isUndefined(patch.subjectIds)) {
			await this.write('subjectIds', normalizeSubjectIds(patch.subjectIds));
		}
	}

	/**
	 * 设置条目归属（是否独立、未独立时并入哪个季）。
	 *
	 * 两者互斥：`asEntry=true` 时忽略并清空 `hostSeasonId`（独立季不再「属于」谁，不报错）；
	 * `asEntry=false` 时目标必须是同系列、非自身、本身独立的季，否则 400。
	 * 这样不会把矛盾状态写进库文件，读取层也不用猜。
	 */
	public async updateEntry(asEntry: boolean, hostSeasonId: string) {
		if (asEntry) {
			await this.write('asEntry', true);
			await this.write('hostSeasonId', '');
			return;
		}
		const independent = [] as string[];
		for (const season of await this.series.seasons) {
			if (season === this) {
				continue;
			}
			if (await season.asEntry) {
				independent.push(await season.id);
			}
		}
		const target = normalizeHostSeasonId(hostSeasonId, independent, await this.id);
		if (hostSeasonId && !target) {
			const message = '不能并入一个不属于本系列的季或未独立展示的季';
			throw new ApiError(Status.Failed, message, message);
		}
		await this.write('asEntry', false);
		await this.write('hostSeasonId', target);
	}

	public async updateEpisodeSort(getTarget: () => Episode | Promise<Episode>, position: number) {
		// 目标集必须在队列内解析，保证并发调整按队列中的最新状态计算。
		const task = this.episodeSortQueue.then(async () => this.doUpdateEpisodeSort(await getTarget(), position));
		this.episodeSortQueue = task.catch(() => {});
		return await task;
	}

	/**
	 * 按给定顺序整体重写剧集排序。
	 *
	 * 与 `updateEpisodeSort` 的「移动到第 N 位」是两件事：这里没有位置参数，也不做
	 * `Math.max(1, ...)` 钳制 —— 传入的 id 顺序就是最终顺序，内部统一重编号为 1..N。
	 * 外部数据源（Bangumi 同步、导入清单）一次性覆盖整季顺序时用它，避免逐集调用产生
	 * 中间态，也避免把「官方集号」这类非项目内语义直接写进 `sort`。
	 *
	 * - `ids` 未覆盖的集排在末尾，保持各自原有的相对顺序，不会因为漏传而丢失。
	 * - 传入不属于本季或重复的 id 直接抛错，不静默丢弃。
	 *
	 * @returns 重排后的集数组，顺序与最终 `sort` 一致
	 */
	public async rewriteEpisodeOrder(ids: string[]) {
		const task = this.episodeSortQueue.then(() => this.doRewriteEpisodeOrder(ids));
		// 队列只关心「上一个任务结束」，不传递返回值，也不让失败中断后续任务。
		this.episodeSortQueue = task.then(
			() => {},
			() => {},
		);
		return await task;
	}

	/**
	 * 写入集数数字，并把新设置数字的集插进当前顺序；与拖拽共用排序队列。
	 *
	 * `ends` 是合并集的结束集号，只有 Bangumi 同步会传：`updates` 里的每一项都会把区间
	 * 整体重写一次，因此没出现在 `ends` 里的集就是「单集」，旧区间会被清掉，
	 * 不会留下「文件已经不是合并集、标签还写着 1-3」的脏数据。
	 */
	public async updateEpisodeNumbers(updates: Map<string, number | null>, ends: Map<string, number> = new Map()) {
		const task = this.episodeSortQueue.then(() => this.doUpdateEpisodeNumbers(updates, ends));
		this.episodeSortQueue = task.then(
			() => {},
			() => {},
		);
		return await task;
	}

	private async doUpdateEpisodeNumbers(
		updates: Map<string, number | null>,
		ends: Map<string, number>,
	): Promise<Episode[]> {
		const episodes = await this.episodes;
		const entries = await Promise.all(
			episodes.map(async (episode) => ({
				episode,
				id: await episode.id,
				sort: await episode.sort,
				episodeNumber: await episode.episodeNumber,
			})),
		);
		const byId = new Map(entries.map((entry) => [entry.id, entry]));
		for (const [id, number] of updates) {
			if (!byId.has(id)) {
				throw new Error(`集 ${id} 不属于季 ${this.seasonName}`);
			}
			if (number !== null && (!Number.isFinite(number) || number < 0)) {
				throw new Error(`集 ${id} 的集数数字无效`);
			}
		}
		const numbers = new Map([...updates].filter((entry): entry is [string, number] => entry[1] !== null));
		const ids = insertEpisodeNumbers(entries, numbers);
		const current = [...entries].sort((a, b) => a.sort - b.sort).map((entry) => entry.id);
		const moved = ids.some((id, index) => id !== current[index]);
		/*
		 * 不给未设置集号的集补数字。
		 *
		 * 以前插入 2.5 时会把未编号的集「固化」成当前 sort，否则它们显示成新位置会像跳号。
		 * 现在没有集号的行只显示季内序号（序号本来就跟着位置走），固化反而有害：
		 * 对不上官方剧集的额外视频（NCOP、OVA、花絮）会凭空得到「第 13 集」这样的数字，
		 * 而且从此再也分不清它是正片还是附赠内容。数字只能来自官方或用户手动设置。
		 */
		for (const [id, number] of updates) {
			await byId.get(id)!.episode.rewriteEpisodeNumber(number === null ? void 0 : number, ends.get(id));
		}
		if (moved) {
			for (let index = 0; index < ids.length; index++) {
				await byId.get(ids[index]!)!.episode.rewriteSort(index + 1);
			}
			episodes.splice(0, episodes.length, ...ids.map((id) => byId.get(id)!.episode));
		}
		return episodes;
	}

	/**
	 * 按“移动到第 N 位”重排剧集顺序。
	 *
	 * 与季排序同理：不依赖新旧 sort 做区间平移，而是按当前 sort 推导顺序、
	 * 移动目标集后统一重编号，并原地重排缓存数组，避免接口返回的顺序滞后于落库结果。
	 */
	private async doUpdateEpisodeSort(target: Episode, position: number) {
		const episodes = await this.episodes;
		if (!episodes.length) {
			return;
		}
		const entries = await Promise.all(episodes.map(async (episode) => ({ episode, sort: await episode.sort })));
		entries.sort((a, b) => a.sort - b.sort);
		const ordered = entries.map((item) => item.episode);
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
		episodes.splice(0, episodes.length, ...ordered);
	}

	/**
	 * 按 id 数组整体重排剧集。
	 *
	 * 先把当前集按 `sort` 推导成有序数组，再按传入顺序取出、未列出的追加在后面，
	 * 最后统一 `rewriteSort(index + 1)` 重编号并原地更新缓存数组 —— 与拖拽排序共用
	 * 同一套「重编号 + 原地重排」的写法，避免接口返回顺序滞后于落库结果。
	 *
	 * 校验发生在写入之前：只要有任何一个 id 不合法，整次重排都不会落盘。
	 */
	private async doRewriteEpisodeOrder(ids: string[]): Promise<Episode[]> {
		const episodes = await this.episodes;
		if (!episodes.length) {
			return episodes;
		}
		const entries = await Promise.all(
			episodes.map(async (episode) => ({ episode, id: await episode.id, sort: await episode.sort })),
		);
		entries.sort((a, b) => a.sort - b.sort);
		const byId = new Map(entries.map((item) => [item.id, item]));

		const ordered: Episode[] = [];
		const picked = new Set<string>();
		for (const id of ids) {
			const entry = byId.get(id);
			if (!entry) {
				throw new Error(`集 ${id} 不属于季 ${this.seasonName}，无法参与排序`);
			}
			if (picked.has(id)) {
				throw new Error(`集 ${id} 在排序数组中重复出现`);
			}
			picked.add(id);
			ordered.push(entry.episode);
		}
		// 没有出现在 ids 里的集保持原有相对顺序，追加在末尾，避免调用方漏传导致集被排除
		for (const entry of entries) {
			if (!picked.has(entry.id)) {
				ordered.push(entry.episode);
			}
		}

		for (let index = 0; index < ordered.length; index++) {
			await ordered[index]!.rewriteSort(index + 1);
		}
		episodes.splice(0, episodes.length, ...ordered);
		return episodes;
	}
	// endregion

	// region 空集占位
	/** 当前占位列表，按集号升序；空数组表示「没有已知的缺集」 */
	public async getSlots(): Promise<SeasonSlot[]> {
		return await this.field('slots');
	}

	/** 按占位 id 取一条；绑定文件前用它算目标文件名 */
	public async findSlot(slotId: string): Promise<SeasonSlot | undefined> {
		const slots = await this.getSlots();
		return slots.find((slot) => slot.id === slotId);
	}

	/**
	 * 按官方剧集补齐占位。
	 *
	 * 只做加法：已有占位、用户删掉的占位、已经有文件的集号都不会再补。
	 * 返回真正新增的部分，调用方据此决定要不要提示。
	 */
	public async syncSlots(rows: SeasonSlotInput[], covered: Set<number>): Promise<SeasonSlot[]> {
		const store = await this.store;
		const existing = new Set(store.slots.map((slot) => slot.number));
		const dismissed = new Set(store.dismissedSlots);
		const added: SeasonSlot[] = [];
		for (const row of rows) {
			if (existing.has(row.number) || dismissed.has(row.number) || covered.has(row.number)) {
				continue;
			}
			added.push({ id: `slot-${row.number}`, number: row.number, title: row.title, kind: row.kind });
		}
		if (!added.length) {
			return added;
		}
		const next = normalizeSeasonSlots([...store.slots, ...added]);
		await this.write('slots', next);
		return added;
	}

	/**
	 * 删掉一条占位。
	 *
	 * 集号记进 `dismissedSlots`：这是用户明确说「这一集我不准备下」，
	 * 下次同步不能又把它补回来。返回是否真的删掉了（已被删过时 false）。
	 */
	public async removeSlot(slotId: string): Promise<boolean> {
		const store = await this.store;
		const slots = store.slots;
		const index = slots.findIndex((slot) => slot.id === slotId);
		if (index < 0) {
			return false;
		}
		const [removed] = slots.splice(index, 1);
		store.dismissedSlots = normalizeSlotNumbers([...store.dismissedSlots, removed!.number]);
		await this.write('slots', normalizeSeasonSlots(slots));
		return true;
	}

	/**
	 * 绑定成功后消费占位（文件已经落进季目录、并且已登记成集）。
	 *
	 * 返回被消费的那条占位；占位在落位前被删掉时返回 undefined，调用方按普通新增处理，
	 * 不因为「占位没了」就把已经下好的文件丢掉。
	 */
	public async consumeSlot(slotId: string): Promise<SeasonSlot | undefined> {
		const store = await this.store;
		const slots = store.slots;
		const index = slots.findIndex((slot) => slot.id === slotId);
		if (index < 0) {
			return void 0;
		}
		const [removed] = slots.splice(index, 1);
		await this.write('slots', normalizeSeasonSlots(slots));
		return removed;
	}
	// endregion

	private async initialize(resolve: PromiseResolve<SeasonStore>, reject: PromiseReject) {
		// 一次 stat 同时判断存在与类型，授权复核并行执行，避免三次串行文件系统调用
		const [stats, directoryAllowed] = await Promise.all([
			fs.stat(this.directory).catch(() => null),
			Season.isAllowedDirectory(this.directory),
		]);
		if (!stats) {
			return reject(new Error(`季目录 ${this.directory} 不存在`));
		}
		if (!stats.isDirectory()) {
			return reject(new Error(`季目录 ${this.directory} 不是一个文件夹`));
		}
		if (!directoryAllowed) {
			return reject(new Error(`季目录 ${this.directory} 不被允许访问`));
		}

		// 配置文件中的季数组数据
		const configs = (await this.series.getConfig()).seasons;

		this.resolveSeasonConfig(configs, resolve);
	}

	private resolveSeasonConfig(configs: SeasonStore[], resolve: PromiseResolve<SeasonStore>) {
		const id = this.hashId;
		// 排序要从 1 开始
		const sort = Math.max(0, ...configs.map((item) => item.sort)) + 1;
		if (!configs.find((config) => config.id === id)) {
			configs.push({
				id: id,
				sort: sort,
				path: this.seasonName,
				title: this.seasonName,
				description: '',
				date: [],
				types: [],
				status: 0,
				images: [],
				subjectIds: [],
				asEntry: false,
				hostSeasonId: '',
				episodes: [],
				slots: [],
				dismissedSlots: [],
			} satisfies SeasonStore);
		}
		const config = configs.find((item) => item.id === id)!;
		config.id = id;
		config.sort = config.sort || sort;
		config.path = this.seasonName;
		config.title = config.title || this.seasonName;

		// 季级元数据只在内存里补默认值，不因为扫描而写盘：只有用户真正改动字段时才落盘。
		config.description = config.description ?? '';
		config.date = Array.isArray(config.date) ? config.date : [];
		config.types = Array.isArray(config.types) ? config.types : [];
		config.status = config.status ?? 0;
		config.images = normalizeSeasonImages((config as { images?: unknown }).images);
		config.subjectIds = normalizeSubjectIds(config.subjectIds);
		// 缺省按「有绑定即独立」派生，只在这一处发生；前端与编排层只读 asEntry。
		config.asEntry = typeof config.asEntry === 'boolean' ? config.asEntry : config.subjectIds.length > 0;
		config.hostSeasonId = typeof config.hostSeasonId === 'string' ? config.hostSeasonId : '';
		// 独立季不「属于」谁；指向自身的悬空值回落到「并入系列」。
		if (config.asEntry || config.hostSeasonId === id) {
			config.hostSeasonId = '';
		}

		config.episodes = config.episodes || [];
		config.slots = normalizeSeasonSlots((config as { slots?: unknown }).slots);
		config.dismissedSlots = normalizeSlotNumbers((config as { dismissedSlots?: unknown }).dismissedSlots);
		resolve(config);
	}
}

/**
 * 归一化季图集配置。
 *
 * 只接受 `{ path, sort }[]`：季图集是本轮新增的字段，不存在任何历史形状
 * （v1 的季没有图片字段），因此这里不做字符串/单值兜底——那类兼容分支只能进迁移脚本。
 * 脏值逐项丢弃，不阻断整个季。
 */
function normalizeSeasonImages(value: unknown): SeriesImagesStoreStruct {
	if (!Array.isArray(value)) {
		return [];
	}
	const images = [] as SeriesImagesStoreStruct;
	for (const item of value) {
		if (!item || typeof item !== 'object') {
			continue;
		}
		const reference = (item as { path?: unknown }).path;
		if (typeof reference !== 'string' || !reference) {
			continue;
		}
		const sort = (item as { sort?: unknown }).sort;
		images.push({
			path: reference,
			sort: typeof sort === 'number' && Number.isFinite(sort) ? sort : images.length + 1,
		});
	}
	return images;
}

/**
 * 归一化空集占位配置。
 *
 * 与图集同一策略：逐项丢弃脏值，不阻断整个季。`number` 必须是 0 以上的整数——
 * 占位的唯一意义是「第几集」，集号不可信的占位没有任何用处（文件名也从它生成）。
 */
function normalizeSeasonSlots(value: unknown): SeasonSlot[] {
	if (!Array.isArray(value)) {
		return [];
	}
	const slots: SeasonSlot[] = [];
	const seen = new Set<number>();
	for (const item of value) {
		if (!item || typeof item !== 'object') {
			continue;
		}
		const number = (item as { number?: unknown }).number;
		if (typeof number !== 'number' || !Number.isInteger(number) || number < 0 || seen.has(number)) {
			continue;
		}
		seen.add(number);
		const title = (item as { title?: unknown }).title;
		slots.push({
			id: `slot-${number}`,
			number,
			title: typeof title === 'string' ? title.trim().slice(0, 120) : '',
			kind: 'main',
		});
	}
	return slots.sort((a, b) => a.number - b.number);
}

/** 归一化「用户删掉的占位集号」：只接受非负整数，去重 */
function normalizeSlotNumbers(value: unknown): number[] {
	if (!Array.isArray(value)) {
		return [];
	}
	const numbers = value.filter(
		(item): item is number => typeof item === 'number' && Number.isInteger(item) && item >= 0,
	);
	return [...new Set(numbers)];
}
