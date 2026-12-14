import type { Episode as IEpisode } from '~types/videos';
import type { EpisodeKind } from '~shared/episode-kind';
import { isEpisodeKind } from '~shared/episode-kind';
import { ref } from 'vue';
import { Common, patchField, serverTitle, type FieldRefs } from './common';
import { updateEpisodeKind, updateEpisodeSort, updateEpisodeTitle } from '@/api/episode';

export class Episode extends Common implements IEpisode {
	protected static cache: Map<string, Episode> = new Map();

	private values: FieldRefs<IEpisode> = {
		id: ref(''),
		sort: ref(0),
		episodeNumber: ref<number | undefined>(void 0),
		episodeNumberEnd: ref<number | undefined>(void 0),
		path: ref(''),
		extension: ref(''),
		title: ref(''),
		kind: ref<EpisodeKind>('main'),
		sourceId: ref(''),
	};

	private requestStatus = this.createStatus('title', 'sort', 'kind');

	constructor(episode: IEpisode) {
		if (Episode.cache.has(episode.id)) {
			return Episode.cache.get(episode.id)!;
		}

		super();

		this.writeDto(episode);
		Episode.cache.set(episode.id, this);
	}

	/**
	 * 按 id 取实例并用 DTO 覆盖字段。
	 *
	 * 写入后重取列表（同步、刷新）必须走这里：`new Episode(dto)` 只会返回缓存里的旧对象，
	 * 看起来「拿到新数据」，实际字段还是同步前的。
	 */
	public static fromDto(episode: IEpisode) {
		const cached = Episode.cache.get(episode.id);
		if (!cached) {
			return new Episode(episode);
		}
		cached.writeDto(episode);
		return cached;
	}

	/** 用 DTO 覆盖全部字段；实例被多处引用，只能就地更新 */
	public syncFromDto(episode: IEpisode) {
		this.writeDto(episode);
	}

	private writeDto(episode: IEpisode) {
		for (const key of Object.keys(this.values) as Array<keyof IEpisode>) {
			(this.values[key] as Ref<unknown>).value = episode[key];
		}
		// 历史数据没有 kind，按正片兜底，避免界面出现空白标记
		this.values.kind.value = isEpisodeKind(episode.kind) ? episode.kind : 'main';
		this.values.episodeNumber.value =
			typeof episode.episodeNumber === 'number' && Number.isFinite(episode.episodeNumber)
				? episode.episodeNumber
				: void 0;
		// 区间必须严格大于起始集号，否则按单集处理：库文件可能被手工改过
		this.values.episodeNumberEnd.value =
			typeof episode.episodeNumberEnd === 'number' &&
			Number.isFinite(episode.episodeNumberEnd) &&
			episode.episodeNumberEnd > (this.values.episodeNumber.value ?? -1)
				? episode.episodeNumberEnd
				: void 0;
		// 旧数据没有片源标识，空串即「来源未知」
		this.values.sourceId.value = typeof episode.sourceId === 'string' ? episode.sourceId : '';
	}

	// region 属性访问器

	public get id() {
		return this.values.id.value;
	}

	public get sort() {
		return this.values.sort.value;
	}

	public get episodeNumber() {
		return this.values.episodeNumber.value;
	}

	/** 合并集覆盖到的最后一集；缺省表示这个文件只有一集 */
	public get episodeNumberEnd() {
		return this.values.episodeNumberEnd.value;
	}

	public get path() {
		return this.values.path.value;
	}

	public get extension() {
		return this.values.extension.value;
	}

	public get title() {
		return this.values.title.value;
	}

	public get kind() {
		return this.values.kind.value;
	}

	/** 片源标识；只用于追溯与换源去重，界面不直接展示 */
	public get sourceId() {
		return this.values.sourceId.value;
	}
	// endregion

	// region 属性更新时的响应式状态
	public get titleRef() {
		return this.requestStatus.get('title');
	}

	public get sortRef() {
		return this.requestStatus.get('sort');
	}

	public get kindRef() {
		return this.requestStatus.get('kind');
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
			() => updateEpisodeTitle(this.id, next),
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
		return await patchField(this.values, this.requestStatus, 'sort', sort, () => updateEpisodeSort(this.id, sort));
	}

	/**
	 * 仅同步本地 sort，不发起请求。
	 *
	 * 拖拽排序时服务端会把区间内其它集 ±1 平移，客户端据此对齐本地字段，
	 * 避免界面上显示的序号与实体 sort 长期不一致。
	 */
	public syncSort(sort: number) {
		this.values.sort.value = sort;
	}

	/** 手动改集号后用服务端返回的完整排序快照同步字段。 */
	public syncNumberAndSort(value: Pick<IEpisode, 'sort' | 'episodeNumber' | 'episodeNumberEnd'>) {
		this.values.sort.value = value.sort;
		this.values.episodeNumber.value = value.episodeNumber;
		this.values.episodeNumberEnd.value = value.episodeNumberEnd;
	}
	// endregion

	// region 更新集类型
	/** 切换正片 / 特别篇；只影响标注，不改变集在季内的顺序 */
	public async updateKind(kind: EpisodeKind) {
		return await patchField(
			this.values,
			this.requestStatus,
			'kind',
			kind,
			() => updateEpisodeKind(this.id, kind),
			(result) => (isEpisodeKind(result) ? result : void 0),
		);
	}
	// endregion
}
