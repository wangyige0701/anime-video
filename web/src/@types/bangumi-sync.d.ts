/**
 * Bangumi 同步接口的响应结构。
 *
 * 与服务端 `server/src/integrations/bangumi/sync.ts` 的导出类型一一对应，
 * 前端只消费这些结果，不重复定义推断规则。
 */
import type { EpisodeKind } from '~shared/episode-kind';

/** 搜索命中的 Bangumi 条目 */
export interface BangumiCandidate {
	id: number;
	name: string;
	nameCn: string;
	date?: string;
	eps?: number;
	/** 平台：TV / OVA / 剧场版等 */
	platform?: string;
}

/** 单个本地季的匹配建议 */
export interface BangumiMatchSeason {
	seasonId: string;
	/** 当前季标题：面板用它做标题，不再显示目录名 */
	title: string;
	/** 相对系列目录的路径，仅在标题为空时兜底展示 */
	path: string;
	fileCount: number;
	specialCount: number;
	sampleFiles: string[];
	/** AI 建议的季顺序，未给出时为空 */
	order?: number;
	subjectIds: number[];
}

export interface BangumiMatchResult {
	seriesId: string;
	seriesName: string;
	seasons: BangumiMatchSeason[];
	candidates: BangumiCandidate[];
	/** 本次实际检索的关键词与每个关键词翻页数 */
	keywords?: string[];
	pages?: number;
	/** 每个关键词每一页的原始搜索响应（含重复、未选中与失败的请求） */
	searchRequests: BangumiSearchRequest[];
	notes: string;
	warnings: string[];
}

/** 搜索结果 / 条目详情接口返回的条目原始行（只声明同步用到的字段） */
export interface BangumiRawSubject {
	id: number;
	name: string;
	name_cn?: string;
	date?: string;
	eps?: number;
	type?: number;
	platform?: string;
	tags?: Array<{ name: string; count: number }>;
	rating?: { score?: number; total?: number };
	collection?: Record<string, number>;
	total_episodes?: number;
	meta_tags?: string[];
	summary?: string;
	images?: Record<string, string>;
}

/** 剧集接口返回的原始行（未按 type 筛选） */
export interface BangumiRawEpisode {
	id: number;
	subject_id?: number;
	/** 0 本篇 / 1 特别篇 / 2 OP / 3 ED / 4 PV / 5 MAD / 6 其他 */
	type: number;
	sort: number;
	/** 条目内 1-based 序号，跨条目重复且 SP 恒为 0，界面只展示不参与判断 */
	ep?: number;
	name?: string;
	name_cn?: string;
	airdate?: string;
	duration?: string;
	duration_seconds?: number;
	disc?: number;
}

/** 一次搜索分页请求的原始记录：每关键词每页一条，失败也保留 */
export interface BangumiSearchRequest {
	keyword: string;
	/** 1-based 页序 */
	page: number;
	offset: number;
	ok: boolean;
	/** 上游返回的命中总数；失败时为 0 */
	total: number;
	error?: string;
	/** 原始响应行，未去重、未过滤 */
	data: BangumiRawSubject[];
	/** 本次未请求 Bangumi、沿用前端回传的缓存页 */
	cached?: boolean;
}

/** 一个条目的详情与剧集请求的原始记录 */
export interface BangumiSubjectRequest {
	subjectId: number;
	ok: boolean;
	error?: string;
	/** 详情请求失败时为 null */
	detail: BangumiRawSubject | null;
	/** 剧集请求失败时为空数组 */
	episodes: BangumiRawEpisode[];
	/** 本次未请求 Bangumi、沿用前端缓存的条目数据 */
	cached?: boolean;
}

/** `match` 入参回传的搜索页缓存：仅成功页，供服务端跳过重复搜索 */
export interface BangumiSearchPageCache {
	keyword: string;
	offset: number;
	total: number;
	data: BangumiRawSubject[];
}

/** `preview` 入参回传的条目缓存：仅成功请求的详情与全部原始剧集 */
export interface BangumiSubjectCache {
	subjectId: number;
	detail: BangumiRawSubject;
	episodes: BangumiRawEpisode[];
}

/** 某个关键词查到第几页；与服务端 `bangumi/progress.ts` 一一对应 */
export interface BangumiSearchKeywordProgress {
	keyword: string;
	/** 已完成的页数，0 表示第一页还没回来 */
	donePages: number;
	pages: number;
	/** 该关键词已取回条数 */
	rows: number;
	done: boolean;
}

/** 匹配中的检索进度，由 `bangumi.match.progress` 事件推送 */
export interface BangumiSearchProgress {
	pages: number;
	keywords: BangumiSearchKeywordProgress[];
	/** 所有关键词累计条数，去重前 */
	rows: number;
	/** `search` 还在查 Bangumi；`model` 搜索完成、正在让模型挑选 */
	phase: 'search' | 'model';
	startedAt: number;
	updatedAt: number;
}

/** 事件载荷：`progress` 为 null 表示这次匹配已结束（连接上要收起进度） */
export interface BangumiSearchProgressEvent {
	seriesId: string;
	progress: BangumiSearchProgress | null;
}

/** 预览里的一集：`position` 是落库位置，`officialSort` 可同步为独立集数数字 */
export interface BangumiPreviewEpisode {
	episodeId: string;
	fileName: string;
	position: number;
	officialSort: number | null;
	/** 正片 / 特别篇 / OVA / OAD / 自定义；`unmatched` 表示未对上官方集 */
	kind: EpisodeKind | 'unmatched';
	title: string;
	officialTitle: string;
	/** 合并集覆盖的集数，0 表示普通文件 */
	coveredCount: number;
	/** 合并集覆盖的各集标题，按播出顺序；普通文件为空数组 */
	coveredTitles: string[];
	/** 合并集的结束集号；`null` 表示单集，或覆盖的官方集不连续 */
	episodeNumberEnd: number | null;
}

/** 季资料：来自该季绑定的条目，与系列资料同构 */
export interface BangumiPreviewSeasonProfile {
	title: string;
	description: string;
	date: [number, number] | null;
	/** 0 = 无法从官方剧集推导，不会被默认勾选 */
	status: number;
	types: number[];
	typesMatched: string[];
	typesUnmatched: string[];
}

/** 可下载的封面尺寸：`grid` 只用于列表缩略图，不入库 */
export type BangumiImageSize = 'large' | 'common' | 'medium' | 'small';

/** 条目剧集的原始行（未按 type 筛选） */
export interface BangumiPreviewSubjectEpisode {
	id: number;
	/** 0 本篇 / 1 特别篇 / 2 OP / 3 ED / 4 PV / 5 MAD / 6 其他 */
	type: number;
	sort: number;
	name: string;
	nameCn: string;
	airdate: string;
}

/** 预览里的一个条目及其封面（图片选择器的「Bangumi 图片」栏） */
export interface BangumiPreviewSubject {
	subjectId: number;
	name: string;
	nameCn: string;
	/** 上游缺失某一档时该字段为空 */
	images: Partial<Record<BangumiImageSize, string>>;
	/** 平台：TV / OVA / 剧场版等 */
	platform?: string;
	date?: string;
	eps?: number;
	totalEpisodes?: number;
	tags?: Array<{ name: string; count: number }>;
	metaTags?: string[];
	summary?: string;
	/** 接口返回的原始剧集行 */
	episodes?: BangumiPreviewSubjectEpisode[];
}

export interface BangumiPreviewSeason {
	seasonId: string;
	/** 该季所属的系列 id（合并组里通常是成员系列）：封面要下到他自己的 `.img` */
	seriesId: string;
	/** 该季所属系列的当前标题：确认页按系列分 tab 时做标签 */
	seriesTitle: string;
	/** 该季所属系列的绝对路径：图片面板列「已有图片」与拼展示地址都用它 */
	seriesPath: string;
	/** 该季所属系列当前的主季（可能为空）：每个系列各选各的主季，不是共用主系列那一个 */
	seriesMainSeasonId: string;
	path: string;
	fromTitle: string;
	title: string;
	alignment: 'rule' | 'ai' | 'partial';
	episodes: BangumiPreviewEpisode[];
	missing: Array<{ kind: 'main' | 'special'; sort: number; title: string }>;
	notes: string[];
	warnings: string[];
	/** 该季绑定条目的资料；确认页「资料」步骤据此展示「当前 → 改为」 */
	profile: BangumiPreviewSeasonProfile;
	/** 该季有序绑定的条目（首个为主条目）；图片面板据此只列本季条目 */
	subjectIds: number[];
}

export interface BangumiPreviewResult {
	seriesId: string;
	/** 只含图片：系列展示字段归主季，预览不再产出系列资料 */
	seasons: BangumiPreviewSeason[];
	/** 本次涉及的全部条目，按首次出现顺序 */
	subjects: BangumiPreviewSubject[];
	/** 每个被请求条目的详情与全部原始剧集（含未参与当前季对齐的条目、失败请求） */
	subjectRequests: BangumiSubjectRequest[];
	warnings: string[];
}

/** 提交时的结构，字段缺省表示不修改 */
export interface BangumiApplyInput {
	/** 系列自身：标题（用户确认的系列名）与主节点图集 */
	series?: {
		/**
		 * 系列标题：提供即覆盖系列自身，缺省表示不修改。
		 *
		 * 与季标题互相独立，也不参与主季投影；留空时不提交该字段。
		 */
		title?: string;
		/** 主节点图集（有序，`.img/x.jpg`）；提供即覆盖，空数组表示清空 */
		images?: string[];
		/**
		 * 用户在确认页选定的主季；缺省表示不修改。
		 *
		 * 只列本次同步涉及的季，唯一季时界面默认选中它。
		 */
		mainSeasonId?: string;
	};
	/**
	 * 成员系列自己的字段：合并组里每个系列都有一份独立的库文件与 `.img`。
	 *
	 * 主系列走 `series`，这里只放被合并的成员系列；字段缺省表示不修改。
	 * 成员单独的标题与封面必须也能在确认页改——否则取消合并后它没有自己的系列资料。
	 */
	memberSeries?: Array<{
		seriesId: string;
		/** 该系列自己的标题 */
		title?: string;
		/** 该系列主节点图集（有序，`.img/x.jpg`）；提供即覆盖，空数组表示清空 */
		images?: string[];
		/** 该系列自己选的主季 */
		mainSeasonId?: string;
	}>;
	seasons?: Array<{
		seasonId: string;
		title?: string;
		/** 空串表示清空季简介 */
		description?: string;
		date?: { year: number; month: number } | null;
		/** 0 = 清除季状态 */
		status?: number;
		types?: number[];
		/** 绑定条目（有序，首个为主条目）；空数组 = 解绑 */
		subjectIds?: number[];
		/** 是否作为独立条目展示；缺省表示不修改归属 */
		asEntry?: boolean;
		/** 仅 `asEntry === false` 时有效 */
		hostSeasonId?: string;
		/** 该季图集（有序）；提供即覆盖，空数组表示解绑 */
		images?: string[];
		order?: string[];
		episodes?: Array<{
			episodeId: string;
			title: string;
			/** 缺省表示不改集类型；未匹配到官方剧集的集不带该字段 */
			kind?: EpisodeKind;
			/** Bangumi 的 sort，可为 0 或小数；`null` = 清空，缺省表示不改 */
			episodeNumber?: number | null;
			/** 合并集的结束集号；缺省表示单集，会清掉该集已有的区间 */
			episodeNumberEnd?: number;
		}>;
	}>;
}

export interface BangumiApplyResult {
	series: string[];
	seasons: Array<{
		seasonId: string;
		title: boolean;
		order: number;
		episodes: number;
		profile: string[];
		/** 覆盖后的季图集张数；未提交 `images` 时为 0 */
		images: number;
		entry: boolean;
	}>;
}

/** 季级预览：`season` 就是系列级 `seasons[]` 的那一项，不返回系列段（季级不写系列字段） */
export interface BangumiSeasonPreviewResult {
	seasonId: string;
	seriesId: string;
	season: BangumiPreviewSeason;
	/** 这一季绑定条目的封面；季级面板只列这些 */
	subjects: BangumiPreviewSubject[];
	/** 每个被请求条目的详情与全部原始剧集 */
	subjectRequests: BangumiSubjectRequest[];
	warnings: string[];
}

/** 季级写入结果：即系列级 `ApplyResult.seasons[]` 的一项 */
export interface BangumiSeasonApplyResult {
	seasonId: string;
	title: boolean;
	order: number;
	episodes: number;
	profile: string[];
	images: number;
	entry: boolean;
}

/**
 * 批量下载封面的结果。
 *
 * 文件名是内容哈希，前端无法从名字反推「哪一档是哪张」；`refs` 是服务端给出的
 * 条目 + 尺寸 → 引用映射，选择面板按它回填。`created` / `skipped` 仍是文件清单
 * （预览与提示用），旧响应不返回 `refs` 时前端保留前缀正则回落。
 */
export interface BangumiImageDownloadResult {
	created: string[];
	skipped: string[];
	failed: Array<{ subjectId: number; size: BangumiImageSize; message: string }>;
	refs?: Array<{ subjectId: number; size: BangumiImageSize; reference: string }>;
}
