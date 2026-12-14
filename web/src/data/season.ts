import type { Season as ISeason, SeasonSlot } from '~types/videos';
import type { Fn } from '@wang-yige/utils';
import { ref, unref } from 'vue';
import { Common, patchField, serverTitle, type FieldRefs } from './common';
import {
	updateSeasonEntry,
	updateSeasonImages,
	updateSeasonProfile,
	updateSeasonSort,
	updateSeasonTitle,
	type SeasonProfilePatch,
} from '@/api/season';
import { Episode } from './episode';

type SeasonValue = Omit<ISeason, 'episodes'>;

export class Season extends Common implements SeasonValue {
	protected static cache: Map<string, Season> = new Map();

	private values: FieldRefs<SeasonValue> = {
		id: ref(''),
		sort: ref(0),
		path: ref(''),
		title: ref(''),
		description: ref(''),
		date: ref<[number?, number?]>([]),
		types: ref<number[]>([]),
		status: ref(0),
		images: ref<string[]>([]),
		subjectIds: ref<number[]>([]),
		asEntry: ref(false),
		hostSeasonId: ref(''),
		seriesId: ref(''),
		slots: ref<SeasonSlot[]>([]),
	};

	private requestStatus = this.createStatus('title', 'sort', 'profile', 'entry', 'images');

	private _episodes!: Ref<Episode[]>;
	private episodesTrack!: Fn<[]>;
	private episodesUpdate!: Fn<[Episode[]]>;

	constructor(season: ISeason) {
		if (Season.cache.has(season.id)) {
			return Season.cache.get(season.id)!;
		}

		super();

		for (const key of Object.keys(this.values) as Array<keyof SeasonValue>) {
			(this.values[key] as Ref<unknown>).value = season[key];
		}
		// 旧服务端没有占位字段：缺省成空数组，模板里不必到处判空
		this.values.slots.value = Array.isArray(season.slots) ? season.slots : [];

		if (!Season.hasBindCache(season.id)) {
			const { ref, track, update } = Season.createRef<Episode>();
			this.episodesTrack = track;
			this.episodesUpdate = update;
			this._episodes = ref;
			Season.setBindCache(season.id, { ref, track, update });
		} else {
			const { ref, track, update } = Season.getBindCache<Episode>(season.id)!;
			this._episodes = ref;
			this.episodesTrack = track;
			this.episodesUpdate = update;
		}

		Season.cache.set(season.id, this);
	}

	public setEpisodes(episodes: Episode[]) {
		this.episodesUpdate(episodes);
	}

	/**
	 * 替换占位列表（同步/删除接口都直接回传最新值）。
	 *
	 * 不整页重取的理由：占位只是一组数字与标题，重取会把集与季全部重建，
	 * 正在播放的选集列表也会跟着闪一次。
	 */
	public setSlots(slots: SeasonSlot[]) {
		this.values.slots.value = slots;
	}

	// region 属性访问器
	public get id() {
		return this.values.id.value;
	}

	public get sort() {
		return this.values.sort.value;
	}

	public get path() {
		return this.values.path.value;
	}

	public get title() {
		return this.values.title.value;
	}

	public get description() {
		return this.values.description.value;
	}

	public get date() {
		return this.values.date.value;
	}

	public get types() {
		return this.values.types.value;
	}

	public get status() {
		return this.values.status.value;
	}

	/** 季图集，按顺序的绝对路径；首张即卡片封面 */
	public get images() {
		return this.values.images.value;
	}

	public get subjectIds() {
		return this.values.subjectIds.value;
	}

	public get asEntry() {
		return this.values.asEntry.value;
	}

	public get hostSeasonId() {
		return this.values.hostSeasonId.value;
	}

	/** 所属系列 id（DTO 派生字段） */
	public get seriesId() {
		return this.values.seriesId.value;
	}

	public get episodes() {
		this.episodesTrack();
		return unref(this._episodes);
	}

	/** 空集占位：Bangumi 有、本地还没有文件的集 */
	public get slots() {
		return this.values.slots.value;
	}
	// endregion

	// region 属性更新时的响应式状态
	public get titleRef() {
		return this.requestStatus.get('title');
	}

	public get sortRef() {
		return this.requestStatus.get('sort');
	}

	public get profileRef() {
		return this.requestStatus.get('profile');
	}

	public get entryRef() {
		return this.requestStatus.get('entry');
	}

	public get imagesRef() {
		return this.requestStatus.get('images');
	}
	// endregion

	// region 更新标题
	/** 标题允许为空：服务端会还原为默认标题，并用返回值纠正本地值 */
	public async updateTitle(title: string) {
		const next = title.trim();
		await patchField(
			this.values,
			this.requestStatus,
			'title',
			next,
			() => updateSeasonTitle(this.id, next),
			serverTitle,
		);
	}
	// endregion

	// region 更新排序
	/**
	 * 更新服务端排序值。
	 *
	 * @returns 请求是否成功；失败时已回滚本地 sort，调用方可据此恢复列表顺序
	 */
	public async updateSort(sort: number) {
		return await patchField(this.values, this.requestStatus, 'sort', sort, () => updateSeasonSort(this.id, sort));
	}

	/**
	 * 仅同步本地 sort，不发起请求。
	 *
	 * 拖拽排序时服务端会把区间内其它季 ±1 平移，客户端据此对齐本地字段，
	 * 避免排序字段与界面顺序长期不一致。
	 */
	public syncSort(sort: number) {
		this.values.sort.value = sort;
	}
	// endregion

	// region 资料与条目归属
	/**
	 * 覆盖季资料并整体替换本地字段。
	 *
	 * 不做逐字段乐观更新：同步确认页可能一次改多个字段，逐字段回填容易漏；
	 * 失败时本地保持不变，由调用方提示重试。
	 */
	public async updateProfile(patch: SeasonProfilePatch) {
		const season = await this.requestStatus.run('profile', () => updateSeasonProfile(this.id, patch));
		this.applyDto(season);
		return season;
	}

	/** 覆盖季图集（`.img/` 引用数组，空数组 = 解绑） */
	public async updateImages(images: string[]) {
		const season = await this.requestStatus.run('images', () => updateSeasonImages(this.id, images));
		this.applyDto(season);
		return season;
	}

	/** 设置条目归属（是否独立、未独立时并入哪个季） */
	public async updateEntry(asEntry: boolean, hostSeasonId = '') {
		const season = await this.requestStatus.run('entry', () =>
			updateSeasonEntry(this.id, { asEntry, hostSeasonId }),
		);
		this.applyDto(season);
		return season;
	}

	/**
	 * 简介：空串表示清空。
	 *
	 * 季资料是聚合端点，这里不按字段做乐观更新，统一走 `updateProfile()` 后整体替换：
	 * 同步确认页可能同时改多个字段，逐字段回填容易与返回值打架。
	 */
	public async updateDescription(description: string) {
		const patch: SeasonProfilePatch = { description: description.trim() };
		const season = await this.requestStatus.run('profile', () => updateSeasonProfile(this.id, patch));
		this.applyDto(season);
	}

	/** 上线时间；年月必填，清除走 `removeDate()` */
	public async updateDate(year: number, month: number) {
		const patch: SeasonProfilePatch = { date: { year, month } };
		const season = await this.requestStatus.run('profile', () => updateSeasonProfile(this.id, patch));
		this.applyDto(season);
	}

	/** 清除上线时间（`date: null`），界面回落到所属系列 */
	public async removeDate() {
		const patch: SeasonProfilePatch = { date: null };
		const season = await this.requestStatus.run('profile', () => updateSeasonProfile(this.id, patch));
		this.applyDto(season);
	}

	/** 整体覆盖类型集合；空数组表示清空 */
	public async updateTypes(types: number[]) {
		const patch: SeasonProfilePatch = { types: [...types] };
		const season = await this.requestStatus.run('profile', () => updateSeasonProfile(this.id, patch));
		this.applyDto(season);
	}

	/** 状态；0 表示清除（回到「未设置」），与系列侧 `DELETE /series/:id/status` 同一语义 */
	public async updateStatus(status: number) {
		const patch: SeasonProfilePatch = { status };
		const season = await this.requestStatus.run('profile', () => updateSeasonProfile(this.id, patch));
		this.applyDto(season);
	}

	/** 清除状态 */
	public async removeStatus() {
		await this.updateStatus(0);
	}

	// region 详情页共用的「资料字段」表面（见 `data/profile.ts`）
	/**
	 * 季资料是一个聚合端点，四个字段共用同一个写库状态。
	 *
	 * 组件按字段分别读 `descriptionRef / dateRef / typesRef / statusRef`，
	 * 这里都指向 `profile`：一次请求期间四个控件的 loading 同时亮起是正确的表现
	 * （它们确实是同一次写入），比拆出四个永远同步的键更诚实。
	 */
	public get descriptionRef() {
		return this.profileRef;
	}

	public get dateRef() {
		return this.profileRef;
	}

	public get typesRef() {
		return this.profileRef;
	}

	public get statusRef() {
		return this.profileRef;
	}
	// endregion

	/**
	 * 用服务端返回的完整季 DTO 刷新本地字段与集列表。
	 *
	 * 供季详情页在同步写入后重新取一次详情：`Season` 与 `Episode` 都按 id 缓存，
	 * `new Season(dto)` 会直接返回旧实例，必须显式把新值写进去。
	 *
	 * 集列表也要一并写回：Bangumi 季级同步改的正是集标题、类型与集号，只覆盖季字段会让
	 * 集行停在同步前（看起来像「同步完页面没刷新」）。复用缓存实例而不是新建，
	 * 播放列表与关系 ref 才不会指向另一份状态。
	 */
	public syncFromDto(season: ISeason) {
		this.applyDto(season);
		if (Array.isArray(season.episodes)) {
			this.setEpisodes(season.episodes.map((episode) => Episode.fromDto(episode)));
		}
	}

	/** 服务端返回完整季 DTO，用它整体覆盖本地字段（episodes 由 `setEpisodes` 单独维护） */
	private applyDto(season: ISeason) {
		for (const key of Object.keys(this.values) as Array<keyof SeasonValue>) {
			(this.values[key] as Ref<unknown>).value = season[key];
		}
		// 旧服务端没有占位字段：缺省成空数组，模板里不必到处判空
		this.values.slots.value = Array.isArray(season.slots) ? season.slots : [];
	}
	// endregion
}
