import { isUndefined } from '@wang-yige/utils';
import { normalizeEpisodeKind } from '~shared/episode-kind';
import type { EpisodeKind } from '~shared/episode-kind';
import type {
	BangumiApplyInput,
	BangumiMatchSeason,
	BangumiPreviewEpisode,
	BangumiPreviewResult,
	BangumiPreviewSeason,
	BangumiSearchProgress,
} from '@/@types/bangumi-sync';

/**
 * 一个季最多由三个 Bangumi 条目拼成（split cour），与服务端 `bangumiPreviewSchema` 的上限一致。
 */
export const MAX_SUBJECTS_PER_SEASON = 3;

/** 确认页用当前季标题辨认本地季；拟写入的 Bangumi 标题另在字段差异中展示。 */
export function previewSeasonHeading(season: Pick<BangumiPreviewSeason, 'fromTitle' | 'path'>, index: number): string {
	return season.fromTitle.trim() || season.path.trim() || `第 ${index + 1} 季`;
}

/** 未手动改选时保留当前主季；仅从未设置主季时默认选第一季。 */
export function selectedMainSeasonId(options: readonly string[], picked: string, initial: string): string {
	if (picked && options.includes(picked)) {
		return picked;
	}
	if (initial) {
		return initial;
	}
	return options[0] ?? '';
}

/** 季资料里除标题外的字段勾选 */
export interface BangumiSeasonProfileSelection {
	description: boolean;
	date: boolean;
	status: boolean;
	types: boolean;
}

/**
 * 一个季的勾选状态：季标题、其余资料字段、是否独立展示、整体重排、逐集标题。
 *
 * `order` 只能整体勾选：服务端要求排序数组是该季全部集的一个排列，
 * 部分勾选无法表达，因此它对应「按预览顺序重排」这一件事。
 *
 * `entry` 只提交 `asEntry: true`：取消勾选表示保持原归属，不提供「同步时改成并入」——
 * 那属于未绑定条目的季的并入选择器，不在这条链路里。
 */
export interface BangumiSeasonSelection {
	seasonId: string;
	title: boolean;
	profile: BangumiSeasonProfileSelection;
	entry: boolean;
	order: boolean;
	episodes: Record<string, boolean>;
}

/** 预览页的勾选状态 */
export interface BangumiSelection {
	seasons: BangumiSeasonSelection[];
}

/**
 * 对比用的本地数据快照。
 *
 * 只取会被同步覆盖的字段：勾选状态要据此把「与当前完全一致」的项排除掉，
 * 否则用户会把大量没有变化的条目一起提交，既浪费写请求也让 diff 难以阅读。
 */
export interface BangumiCurrentSnapshot {
	/**
	 * 系列主节点只剩图集。
	 *
	 * 标题/简介/日期/状态/类型是主季的投影，不参与同步对比——同步只写季，
	 * 系列展示字段由主季自动跟随，比较它们只会制造一份永远「有变化」的假差异。
	 */
	series: {
		/** 当前主节点图集（有序引用），图片面板据此判断「顺序是否真的变了」 */
		images: string[];
	};
	/**
	 * 被合并成员系列自己的资料。
	 *
	 * 确认页每个系列 tab 都要显示、并允许修改它自己的标题与封面——合并组里每个系列
	 * 是一份独立的库文件与 `.img`，只认主系列的话，成员在取消合并后连自己的封面都没有。
	 * 没有成员时该字段缺省（保持快照形状与从前一致）。
	 */
	members?: Array<{
		seriesId: string;
		title: string;
		/** 当前主节点图集（有序引用） */
		images: string[];
	}>;
	seasons: Array<{
		seasonId: string;
		/** 当前季标题 */
		title: string;
		description: string;
		date?: Array<number | undefined> | null;
		status: number;
		types: number[];
		/** 当前是否已独立展示，用于判断归属是否需要改写 */
		asEntry: boolean;
		subjectIds: number[];
		/** 当前展示顺序的 episodeId，用于判断「重排」是否真的会改变顺序 */
		episodeIds: string[];
		/** episodeId → 当前标题 */
		episodeTitles: Record<string, string>;
		/** episodeId → 当前集类型；同步会把类型一起写入，比对时必须带上 */
		episodeKinds: Record<string, EpisodeKind>;
		/** episodeId → 已保存的独立集数数字；缺省表示旧数据仍使用索引 */
		episodeNumbers?: Record<string, number | undefined>;
		/** episodeId → 合并集的结束集号；缺省表示单集 */
		episodeNumberEnds?: Record<string, number | undefined>;
		/** 当前季图集（有序引用） */
		images: string[];
	}>;
}

/**
 * 逐项对比结果：`true` 表示与当前数据一致，不需要更新。
 *
 * 命名统一为「相同」而不是「有变化」，调用方在 UI 上禁用勾选时不用再取反。
 * 预览缺字段时一律判为不同，交给 `createSelection` 的缺失规则处理，
 * 两条规则叠加后都不会被勾选。
 */
export interface BangumiPreviewDiff {
	seasons: Array<{
		title: boolean;
		description: boolean;
		date: boolean;
		status: boolean;
		types: boolean;
		/** 已独立展示 → 无需再写 `asEntry` */
		entry: boolean;
		order: boolean;
		episodes: Record<string, boolean>;
	}>;
}

/**
 * 构造快照所需的最小结构。
 *
 * 取结构化字段而不是 `Series` 类：对话框挂在独立的应用里，拿不到详情页的 provide，
 * 只能把当前值当普通数据传进去；测试也可以直接用普通对象。
 */
export interface BangumiSnapshotSource {
	/** 主节点图集（`.img/x.jpg` 引用）；旧调用方不传按空处理 */
	images?: string[];
	seasons: Array<{
		id: string;
		/** 季资料；旧调用方只传 id 与集时按空值处理 */
		title?: string;
		description?: string;
		date?: Array<number | undefined> | null;
		status?: number;
		types?: number[];
		asEntry?: boolean;
		subjectIds?: number[];
		/** 季图集（`.img/x.jpg` 引用）；旧调用方不传按空处理 */
		images?: string[];
		episodes: Array<{
			id: string;
			title: string;
			kind: EpisodeKind;
			episodeNumber?: number;
			episodeNumberEnd?: number;
		}>;
	}>;
}

/**
 * 被合并成员系列里可以进快照的字段。
 *
 * 只有两项：标题与主节点图集是**系列自己**的字段；简介/日期/类型/状态由它自己的主季
 * 投影，已经随季进快照，不需要在这里再来一份。
 */
export interface BangumiMergedSeriesSource {
	id: string;
	title?: string;
	images?: string[];
}

/**
 * 把详情页的系列对象压成对比用的快照。
 *
 * 只保留会被同步覆盖的字段：字段越多，快照与真实数据不一致的机会越大，
 * 而对比只看这几个字段。季内顺序按当前展示顺序记录，重排判断依赖它。
 *
 * `extraSeasons` 传被合并系列的季：详情页把它们与主系列拼在一起展示，
 * 同步也覆盖同一范围，快照漏掉它们会让成员的季永远判成「有变化」。
 * `members` 传成员系列自己：确认页每个 tab 都要拿它们的当前标题与图集做对比。
 */
export function buildCurrentSnapshot(
	series: BangumiSnapshotSource,
	extraSeasons: BangumiSnapshotSource['seasons'] = [],
	members: BangumiMergedSeriesSource[] = [],
): BangumiCurrentSnapshot {
	const seasons = [...series.seasons, ...extraSeasons];
	return {
		series: { images: [...(series.images ?? [])] },
		...(members.length
			? {
					members: members.map((member) => ({
						seriesId: member.id,
						title: member.title ?? '',
						images: [...(member.images ?? [])],
					})),
				}
			: {}),
		seasons: seasons.map((season) => ({
			seasonId: season.id,
			title: season.title ?? '',
			description: season.description ?? '',
			date: season.date ?? null,
			status: season.status ?? 0,
			types: [...(season.types ?? [])],
			asEntry: season.asEntry ?? false,
			subjectIds: [...(season.subjectIds ?? [])],
			episodeIds: season.episodes.map((episode) => episode.id),
			episodeTitles: Object.fromEntries(season.episodes.map((episode) => [episode.id, episode.title])),
			episodeKinds: Object.fromEntries(season.episodes.map((episode) => [episode.id, episode.kind])),
			episodeNumbers: Object.fromEntries(
				season.episodes
					.filter((episode) => !isUndefined(episode.episodeNumber))
					.map((episode) => [episode.id, episode.episodeNumber]),
			),
			episodeNumberEnds: Object.fromEntries(
				season.episodes
					.filter((episode) => !isUndefined(episode.episodeNumberEnd))
					.map((episode) => [episode.id, episode.episodeNumberEnd]),
			),
			images: [...(season.images ?? [])],
		})),
	};
}

/** 本次提交将写入的条目数量，用于按钮文案与空提交拦截 */
export interface BangumiSelectionSummary {
	/** 涉及的季数 */
	seasons: number;
	/** 系列标题是否要写（0/1）：它是系列自身字段，与季标题分开计数 */
	seriesTitle: number;
	/** 主季是否要切换（0/1） */
	mainSeason: number;
	/** 季标题数 */
	titles: number;
	/** 需要重排的季数 */
	orders: number;
	/** 集标题数 */
	episodes: number;
	/** 季资料字段数（简介 / 日期 / 状态 / 类型 / 绑定），不含季标题 */
	profiles: number;
	/** 本次设为独立展示的季数 */
	entries: number;
	/** 本次写入的图片张数（系列主节点 + 各季） */
	images: number;
	total: number;
}

/**
 * 按 AI 建议的季顺序排列本地季。
 *
 * AI 未给出 `order` 时保留本地顺序；`sort` 必须稳定，否则同一份输入
 * 多次渲染会得到不同顺序，用户在确认页看到的季与提交的季就对不上了。
 */
export function orderSeasonsBySuggestion<T extends Pick<BangumiMatchSeason, 'order'>>(seasons: T[]): T[] {
	return seasons
		.map((season, index) => ({ season, index, key: season.order ?? index + 1 }))
		.sort((a, b) => a.key - b.key || a.index - b.index)
		.map((item) => item.season);
}

/**
 * 生成 `preview` 的入参。
 *
 * - 顺序按 AI 建议排列，服务端会再按条目首播日期决定季内顺序，这里不影响正片归属；
 * - 同一季里重复的条目要去掉，否则官方集序列会出现两遍；
 * - 没有选中任何条目的季直接传空数组，服务端会把它排除在预览之外（当作人工处理）。
 */
export function buildSeasonMapping(seasons: BangumiMatchSeason[]): Array<{ seasonId: string; subjectIds: number[] }> {
	return orderSeasonsBySuggestion(seasons).map((season) => ({
		seasonId: season.seasonId,
		subjectIds: [...new Set(season.subjectIds)],
	}));
}

/**
 * 从预览生成默认勾选状态。
 *
 * 默认只勾选「一定能写」的内容：空标题、空描述、无日期、无类型的字段都不勾，
 * 避免把 Bangumi 缺失的数据当成「清空本地数据」提交。
 * 传入对比结果后，与当前数据完全一致的项同样不勾——它们提交也只会写回同样的值。
 */
export function createSelection(preview: BangumiPreviewResult, diff?: BangumiPreviewDiff): BangumiSelection {
	return {
		seasons: preview.seasons.map((season, index) => {
			const sameSeason = diff?.seasons[index];
			return {
				seasonId: season.seasonId,
				title: !sameSeason?.title && !!season.title.trim(),
				// 资料字段各自独立勾选：只写标题、不写简介是合法组合
				profile: {
					description: !sameSeason?.description && !!season.profile.description.trim(),
					date: !sameSeason?.date && !!season.profile.date,
					status: !sameSeason?.status && season.profile.status > 0,
					types: !sameSeason?.types && season.profile.types.length > 0,
				},
				// 预览里只有绑定条目的季；默认把它们设为独立条目（设计 `01` 2.3 的「有数据即独立」）
				entry: !sameSeason?.entry,
				// 只有一集时重排没有意义，默认不勾选
				order: !sameSeason?.order && season.episodes.length > 1,
				episodes: Object.fromEntries(
					season.episodes.map((episode) => [
						episode.episodeId,
						!sameSeason?.episodes[episode.episodeId] && !!episode.title.trim(),
					]),
				),
			};
		}),
	};
}

/**
 * 逐项对比预览与本地数据。
 *
 * 文本会先归一化空白再比较：「`标题！ `」与「`标题！`」在落库语义上完全一致，
 * 把它们当成变更只会制造无意义的写请求。
 */
export function diffPreview(preview: BangumiPreviewResult, current: BangumiCurrentSnapshot): BangumiPreviewDiff {
	return {
		seasons: preview.seasons.map((season) => {
			const local = current.seasons.find((item) => item.seasonId === season.seasonId);
			return {
				// 季标题用服务端给的 `fromTitle` 对比：它就是本地标题，
				// 不依赖前端缓存里的季对象是否与预览同源
				title: !!season.title.trim() && sameText(season.title, season.fromTitle),
				// 资料字段缺值时不算「相同」：没解析出来不等于本地已经是这个值
				description:
					!!season.profile.description.trim() &&
					sameText(season.profile.description, local?.description ?? ''),
				date: sameDate(season.profile.date, local?.date),
				status: season.profile.status > 0 && season.profile.status === (local?.status ?? 0),
				types: season.profile.types.length > 0 && sameNumberSet(season.profile.types, local?.types ?? []),
				entry: !!local?.asEntry,
				order:
					!!local &&
					// 只有一集（或没有集）时不存在「重排」这回事，直接算一致。
					// 否则预览里会亮红字「顺序将调整」，而复选框同时是禁用的，
					// 汇总的更新数也会比实际下发多一项。
					(season.episodes.length < 2 ||
						sameOrder(
							season.episodes.map((episode) => episode.episodeId),
							local.episodeIds,
						)),
				episodes: Object.fromEntries(
					season.episodes.map((episode) => [
						episode.episodeId,
						!!episode.title.trim() &&
							!Object.values(
								episodeChangeFields(episode, {
									title: local?.episodeTitles[episode.episodeId] ?? '',
									kind: local?.episodeKinds[episode.episodeId],
									number: local?.episodeNumbers?.[episode.episodeId],
									numberEnd: local?.episodeNumberEnds?.[episode.episodeId],
								}),
							).some(Boolean),
					]),
				),
			};
		}),
	};
}

/** 逐集复选框同时写标题、类型与集数；把原因拆开供预览明确展示。 */
export function episodeChangeFields(
	episode: Pick<BangumiPreviewEpisode, 'title' | 'kind' | 'officialSort'> & { episodeNumberEnd?: number | null },
	current: { title: string; kind?: EpisodeKind; number?: number; numberEnd?: number },
) {
	return {
		title: !sameText(episode.title, current.title),
		kind: !sameEpisodeKind(episode.kind, current.kind),
		// 区间也算集数的变化：1-3 改成 1 同样是「集数将更新」，只比起始值会漏判
		number:
			episode.officialSort !== null
				? episode.officialSort !== current.number || (episode.episodeNumberEnd ?? void 0) !== current.numberEnd
				: // 对不上的集会被清空集号：本地还留着旧数字，这一行同样需要更新
					current.number !== void 0,
	};
}

/** 折叠连续空白，避免仅差空格的内容被当成变更 */
function normalizeText(value: string) {
	return value.replace(/\s+/g, ' ').trim();
}

function sameText(a: string, b: string) {
	return normalizeText(a) === normalizeText(b);
}

/**
 * 集类型是否与当前一致。
 *
 * 预览的 `unmatched` 表示没对上官方集，同步不会写 kind、本地原值保持不变，
 * 所以按「一致」处理——否则这类集会被判成有变化却永远应用不掉。
 * 预设值不区分大小写，比较前统一归一化。
 */
function sameEpisodeKind(next: BangumiPreviewEpisode['kind'], current?: EpisodeKind) {
	if (next === 'unmatched') {
		return true;
	}
	return normalizeEpisodeKind(next) === normalizeEpisodeKind(current);
}

/** 类型是无序集合，顺序不同不算变更 */
function sameNumberSet(a: number[], b: number[]) {
	if (a.length !== b.length) {
		return false;
	}
	const sortedA = [...a].sort((x, y) => x - y);
	const sortedB = [...b].sort((x, y) => x - y);
	return sortedA.every((value, index) => value === sortedB[index]);
}

function sameDate(a: [number, number] | null, b?: Array<number | undefined> | null) {
	if (!a?.[0] || !a[1]) {
		return false;
	}
	return a[0] === b?.[0] && a[1] === b?.[1];
}

/** 顺序必须逐位相等：只要有一集挪了位置，重排就有意义 */
function sameOrder(a: string[], b: string[]) {
	return a.length === b.length && a.every((id, index) => id === b[index]);
}

/**
 * 把勾选状态转成 `apply` 入参。
 *
 * 未勾选的字段不出现在结果里——服务端把「字段缺省」当作不修改，
 * 因此这里不能传 `undefined` 之外的占位值，也不能用空数组表达「没选」。
 */
export function buildApplyInput(preview: BangumiPreviewResult, selection: BangumiSelection): BangumiApplyInput {
	const input: BangumiApplyInput = {};

	const seasons: NonNullable<BangumiApplyInput['seasons']> = [];
	for (const season of preview.seasons) {
		const picked = selection.seasons.find((item) => item.seasonId === season.seasonId);
		if (!picked) {
			continue;
		}
		const item: NonNullable<BangumiApplyInput['seasons']>[number] = { seasonId: season.seasonId };
		if (picked.title && season.title.trim()) {
			item.title = season.title.trim();
		}
		// 资料字段各自独立：空字符串是「清空简介」的合法值，非空才默认勾选；
		// 日期 / 状态 / 类型只有在预览给出有效值时才可勾选，不会把缺失写成清空。
		if (picked.profile.description) {
			item.description = season.profile.description.trim();
		}
		if (picked.profile.date && season.profile.date) {
			item.date = { year: season.profile.date[0], month: season.profile.date[1] };
		}
		if (picked.profile.status && season.profile.status) {
			item.status = season.profile.status;
		}
		if (picked.profile.types && season.profile.types.length) {
			item.types = [...season.profile.types];
		}
		// 只提交「独立」；取消勾选表示保持原归属，不写 false
		if (picked.entry) {
			item.asEntry = true;
		}
		// 顺序始终是该季全部集的排列，不能只提交被勾选的集
		const order = season.episodes.map((episode) => episode.episodeId);
		if (picked.order && order.length) {
			item.order = order;
		}
		const episodes = season.episodes
			.filter((episode) => picked.episodes[episode.episodeId] && episode.title.trim())
			.map((episode) => ({
				episodeId: episode.episodeId,
				title: episode.title.trim(),
				// 未匹配到官方剧集的集没有分类可言，只写标题
				...(episode.kind === 'unmatched' ? {} : { kind: normalizeEpisodeKind(episode.kind) }),
				// 对不上官方剧集的额外视频（NCOP / OVA / 合集）不该保留集号：
				// 以前同步会把未编号的集固化成位置号，留下「第 6 集」这样的假集号
				...(episode.officialSort === null ? { episodeNumber: null } : { episodeNumber: episode.officialSort }),
				// 合并集的结束集号：缺省由服务端清掉旧区间，因此不传就是「这一集不再合并」
				...(episode.officialSort === null || episode.episodeNumberEnd === null
					? {}
					: { episodeNumberEnd: episode.episodeNumberEnd }),
			}));
		if (episodes.length) {
			item.episodes = episodes;
		}
		// 除 seasonId 外一项都没有时跳过，避免无意义的写请求
		if (Object.keys(item).length <= 1) {
			continue;
		}
		seasons.push(item);
	}
	if (seasons.length) {
		input.seasons = seasons;
	}
	return input;
}

/** 统计本次提交的写入数量，`total` 为 0 时不应发起请求 */
export function summarizeSelection(input: BangumiApplyInput): BangumiSelectionSummary {
	const seasons = input.seasons ?? [];
	const members = input.memberSeries ?? [];
	// 图集单独统计张数：`Object.keys()` 会把 `images` 也算成一个字段，
	// 那样「换 3 张封面」只会被记成 1 项，页脚的写入数与实际不符。
	// 成员系列的主节点图集同样按张数计，它写的是成员自己的 `.img`
	const images =
		(input.series?.images?.length ?? 0) +
		members.reduce((total, member) => total + (member.images?.length ?? 0), 0) +
		seasons.reduce((total, season) => total + (season.images?.length ?? 0), 0);
	const seasonTitles = seasons.filter((season) => season.title).length;
	// 系列标题按系列算：主系列一个，合并组里每个成员各一个（各自写自己的库文件）
	const seriesTitle = (input.series?.title ? 1 : 0) + members.filter((member) => member.title).length;
	// 主季同理：主系列一个，合并组里每个成员各一个（各自投影自己的页头资料）
	const mainSeason = (input.series?.mainSeasonId ? 1 : 0) + members.filter((member) => member.mainSeasonId).length;
	const orders = seasons.filter((season) => season.order).length;
	const episodes = seasons.reduce((total, season) => total + (season.episodes?.length ?? 0), 0);
	const profiles = seasons.reduce((total, season) => {
		let count = total;
		if (!isUndefined(season.description)) count++;
		if (!isUndefined(season.date)) count++;
		if (!isUndefined(season.status)) count++;
		if (!isUndefined(season.types)) count++;
		if (!isUndefined(season.subjectIds)) count++;
		return count;
	}, 0);
	const entries = seasons.filter((season) => season.asEntry === true).length;
	return {
		seasons: seasons.length,
		seriesTitle,
		mainSeason,
		titles: seasonTitles,
		orders,
		episodes,
		profiles,
		entries,
		images,
		total: seriesTitle + mainSeason + seasonTitles + orders + episodes + profiles + entries + images,
	};
}

/**
 * 页脚汇总文案。
 *
 * 「将写入 14 项」只给总数，用户没法确认勾中的是标题还是重排；这里拆成四类分别计数。
 * 一类都没勾时给出明确说明，避免按钮禁用却不知道为什么。
 */
export function describeSelectionSummary(summary: BangumiSelectionSummary) {
	const parts = [
		summary.seriesTitle ? '系列标题' : '',
		summary.mainSeason ? '主季' : '',
		summary.titles ? `季标题 ${summary.titles}` : '',
		summary.profiles ? `季资料 ${summary.profiles}` : '',
		summary.entries ? `独立展示 ${summary.entries} 季` : '',
		summary.episodes ? `集资料 ${summary.episodes}` : '',
		summary.orders ? `重排 ${summary.orders} 季` : '',
		summary.images ? `图片 ${summary.images} 张` : '',
	].filter(Boolean);
	return parts.length ? `将写入 ${summary.total} 项：${parts.join(' · ')}` : '未勾选任何变更';
}

/** 页脚按钮的标识，宿主与内容组件按它绑定行为 */
export type BangumiFooterKey = 'cancel' | 'start' | 'rematch' | 'back' | 'next' | 'realign' | 'preview' | 'apply';

/** 页脚按钮的展示状态，点击行为由调用方按 `key` 绑定 */
export interface BangumiFooterButton {
	key: BangumiFooterKey;
	content: string;
	type?: 'primary';
	loading: boolean;
	disabled: boolean;
}

/** 决定页脚按钮的状态 */
export interface BangumiFooterState {
	/** 是否已经手动开始同步；为 `false` 时停在说明页，还不会检索 Bangumi */
	started: boolean;
	/** 0 = 匹配季与条目，1 = 确认资料，2 = 确认剧集 */
	step: number;
	matching: boolean;
	previewing: boolean;
	applying: boolean;
	/** 已选出 Bangumi 条目的季数，为 0 时无法生成预览 */
	mappedCount: number;
	/** 已勾选的写入项数，为 0 时不能提交 */
	total: number;
}

/**
 * 按当前步骤算出页脚按钮。
 *
 * 两步的按钮集合完全不同（第二步没有「重新匹配」，第一步没有「上一步」），
 * 因此整组返回而不是逐个显隐；任何一步请求进行中都禁用「取消」，
 * 否则响应会写回一个已经关闭的对话框。
 *
 * **未开始时只给「取消 / 开始同步」**：检索要调 Bangumi、还可能调模型，
 * 不能因为点开面板就自动发生，必须由用户明确确认一次。
 */
/**
 * 匹配进行中的进度文案。
 *
 * 搜索是「关键词并行、单关键词串行翻页」，所以只有一个关键词时能说清「第几页」，
 * 多个关键词只能报「完成几个」。空串表示不显示（没拿到进度或已结束）。
 *
 * 注意 `rows` 是**去重前**的累计条数：它描述的是「网络上取回了多少」，不是最终候选数，
 * 所以文案用「已取回」而不是「候选」——两者在关键词有重叠时会差一截。
 */
export function describeSearchProgress(progress: BangumiSearchProgress | null): string {
	if (!progress) {
		return '';
	}
	if (progress.phase === 'model') {
		return `搜索完成，正在让模型挑选条目…（已取回 ${progress.rows} 条）`;
	}
	const total = progress.keywords.length;
	if (!total) {
		return '正在检索 Bangumi…';
	}
	if (total === 1) {
		const only = progress.keywords[0]!;
		// donePages 是「已完成的页数」，正在查的是下一页；夹一下防止上游提前返回导致越界
		const current = Math.min(only.donePages + 1, only.pages);
		return `正在查询「${only.keyword}」第 ${current}/${only.pages} 页 · 已取回 ${progress.rows} 条`;
	}
	const finished = progress.keywords.filter((item) => item.done).length;
	return `正在查询 ${total} 个关键词（${finished}/${total} 完成）· 已取回 ${progress.rows} 条`;
}

export function describeSyncFooter(state: BangumiFooterState): BangumiFooterButton[] {
	if (!state.started) {
		return [
			{ key: 'cancel', content: '取消', loading: false, disabled: false },
			{ key: 'start', content: '开始同步', type: 'primary', loading: state.matching, disabled: state.matching },
		];
	}
	const busy = state.matching || state.previewing || state.applying;
	if (state.step === 0) {
		return [
			{ key: 'cancel', content: '取消', loading: false, disabled: busy },
			{ key: 'rematch', content: '重新匹配', loading: state.matching, disabled: state.previewing },
			{
				key: 'preview',
				content: '生成预览',
				type: 'primary',
				loading: state.previewing,
				// 匹配进行中也要禁用：此时季→条目的映射还是上一轮的旧值，
				// 点下去会在旧映射上并发跑一次预览（每季一次模型对齐），白花 token
				disabled: !state.mappedCount || state.matching,
			},
		];
	}
	// 资料步骤：这一屏只决定字段与归属，下一步才是集标题与顺序
	if (state.step === 1) {
		return [
			{ key: 'cancel', content: '取消', loading: false, disabled: busy },
			{ key: 'back', content: '上一步', loading: false, disabled: busy },
			{
				key: 'next',
				content: '下一步：剧集',
				type: 'primary',
				loading: false,
				disabled: busy,
			},
		];
	}
	return [
		{ key: 'cancel', content: '取消', loading: false, disabled: busy },
		{ key: 'back', content: '上一步', loading: false, disabled: busy },
		// 第三步唯一能「重算」的入口：改了补充说明要重新生成预览，不能只回第一步再点一次
		{ key: 'realign', content: '重新对齐', loading: state.previewing, disabled: busy },
		{
			key: 'apply',
			content: `应用 ${state.total} 项`,
			type: 'primary',
			loading: state.applying,
			// 重新对齐期间禁用：预览数据还是上一轮的，点下去会把旧标题写进库
			disabled: !state.total || state.previewing,
		},
	];
}

/**
 * 季对齐方式的文案。
 *
 * `partial` 表示规则与模型都没能全部归位，此时预览里的标题有一部分是文件名，
 * 需要在 UI 上明确提示，否则用户会以为整季都同步成功了。
 */
export function describeAlignment(alignment: BangumiPreviewSeason['alignment']) {
	if (alignment === 'rule') {
		return '按集号自动对齐';
	}
	if (alignment === 'ai') {
		return '由模型对齐';
	}
	return '部分对齐';
}
