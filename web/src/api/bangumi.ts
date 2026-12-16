import type {
	BangumiApplyInput,
	BangumiApplyResult,
	BangumiImageDownloadResult,
	BangumiImageSize,
	BangumiMatchResult,
	BangumiPreviewResult,
	BangumiSeasonApplyResult,
	BangumiSeasonPreviewResult,
	BangumiSearchPageCache,
	BangumiSubjectCache,
} from '@/@types/bangumi-sync';
import type {
	BangumiDiscoverSearchInput,
	BangumiDiscoverSearchResult,
	BangumiDiscoverSubject,
} from '@/@types/bangumi-discover';
import { AxiosRequest } from 'axios-useful';
import { ServerRoot } from '~shared/server-route-config';
import { API } from '@/api';

/**
 * Bangumi 同步三段接口。
 *
 * 前两段只读、不落库，最后一段才写入；三段都走 `PREV` 单请求策略，
 * 避免用户在确认前连续点击产生互相覆盖的结果。
 */

/**
 * 搜索并生成季与条目的匹配建议。
 *
 * `hint` 是用户的补充说明（可选）：AI 只看一次输入，没有上下文，
 * 想让模型改方向只能把说明一起带过去重新算一遍。
 *
 * `searchPages` 是本次检索的搜索页数（每个关键词翻几页）：它属于「这一次同步」，
 * 用户可以在面板里随时改，不落到全局设置里——不同系列的常见名字与同名作品数量差别很大。
 */
export interface BangumiMatchOptions {
	hint?: string;
	searchPages?: number;
	/** 额外纳入搜索的候选标题（合并成员 / 本地季标题）：逐个勾选，空数组表示只搜主系列 */
	memberKeywords?: string[];
	/** 用户自己输入的关键词：每个都会独立检索一轮，用于正片与剧场版标题不一致的情况 */
	customKeywords?: string[];
	/** 前端缓存的上次搜索页原始数据：同关键词同 offset 命中时服务端不再请求 Bangumi */
	searchCache?: BangumiSearchPageCache[];
}

export function matchBangumi(seriesId: string, options: BangumiMatchOptions = {}) {
	const body = {
		...(options.hint ? { hint: options.hint } : {}),
		...(options.searchPages ? { searchPages: options.searchPages } : {}),
		// 只在真的选了成员时才带：默认值由服务端决定，前端不重复表达「空」
		...(options.memberKeywords?.length ? { memberKeywords: options.memberKeywords } : {}),
		...(options.customKeywords?.length ? { customKeywords: options.customKeywords } : {}),
		// 缓存按需回传：重新匹配只带已取回的成功页，缺失部分仍由服务端请求
		...(options.searchCache?.length ? { searchCache: options.searchCache } : {}),
	};
	return API.post<any, BangumiMatchResult>(
		`${ServerRoot.DATA}/series/${seriesId}/bangumi/match`,
		Object.keys(body).length ? body : null,
		{},
	);
}

/**
 * 按确认的季映射拉取详情，生成待确认的变更；`hint` 用于重新对齐文件与官方集。
 *
 * `subjectCache` 是前端已取回的条目详情与全部原始剧集：重新对齐 / 重新预览时带回去，
 * 服务端命中的条目不再请求 Bangumi，只有新增条目缺失时才补请求。
 */
export function previewBangumi(
	seriesId: string,
	seasons: Array<{ seasonId: string; subjectIds: number[] }>,
	hint?: string,
	subjectCache?: BangumiSubjectCache[],
) {
	return API.post<any, BangumiPreviewResult>(`${ServerRoot.DATA}/series/${seriesId}/bangumi/preview`, {
		seasons,
		...(hint ? { hint } : {}),
		...(subjectCache?.length ? { subjectCache } : {}),
	});
}

/** 写入勾选的字段、标题与排序 */
export function applyBangumi(seriesId: string, input: BangumiApplyInput) {
	return API.post<any, BangumiApplyResult>(`${ServerRoot.DATA}/series/${seriesId}/bangumi/apply`, input, {
		single: {
			type: AxiosRequest.Single.PREV,
		},
	});
}

/**
 * 季级三段接口：范围收窄到一个季，供季详情页使用。
 *
 * 与系列级共用同一个编排层（服务端 `pickSeasonPreview()` 只返回这一季），
 * 因此请求体的差别只有形状：`preview` 传「这一季的条目数组」，`apply` 传平铺的一个季。
 */
export function matchSeasonBangumi(
	seasonId: string,
	options: Pick<BangumiMatchOptions, 'hint' | 'searchPages' | 'customKeywords' | 'searchCache'> = {},
) {
	const body = {
		...(options.hint ? { hint: options.hint } : {}),
		...(options.searchPages ? { searchPages: options.searchPages } : {}),
		...(options.customKeywords?.length ? { customKeywords: options.customKeywords } : {}),
		...(options.searchCache?.length ? { searchCache: options.searchCache } : {}),
	};
	return API.post<any, BangumiMatchResult>(
		`${ServerRoot.DATA}/season/${seasonId}/bangumi/match`,
		Object.keys(body).length ? body : null,
		{},
	);
}

/** 只生成这一季的资料与集标题 diff；返回里没有系列段。`subjectCache` 同系列级预览复用规则 */
export function previewSeasonBangumi(
	seasonId: string,
	subjectIds: number[],
	hint?: string,
	subjectCache?: BangumiSubjectCache[],
) {
	return API.post<any, BangumiSeasonPreviewResult>(`${ServerRoot.DATA}/season/${seasonId}/bangumi/preview`, {
		subjectIds,
		...(hint ? { hint } : {}),
		...(subjectCache?.length ? { subjectCache } : {}),
	});
}

/** 只写这一季：入参是 `BangumiApplyInput['seasons']` 的单项（含 `seasonId`） */
export function applySeasonBangumi(seasonId: string, item: NonNullable<BangumiApplyInput['seasons']>[number]) {
	return API.post<any, BangumiSeasonApplyResult>(
		`${ServerRoot.DATA}/season/${seasonId}/bangumi/apply`,
		{ ...item, seasonId },
		{
			single: {
				type: AxiosRequest.Single.PREV,
			},
		},
	);
}

/**
 * 批量下载条目封面并入库。
 *
 * 只传条目 id 与尺寸：图片地址由服务端按条目详情解析，前端不持有也不传 URL。
 * 接口只落文件、不改图集，引用由随后的 `apply` 一起写入——用户取消同步时
 * 最多留下几个未被引用的文件。
 *
 * 串行下载、单张失败不阻断其余，因此这里不做 `PREV` 单请求策略：
 * 用户在等一张张图，重新点会重复下载。
 */
export function downloadSeriesImages(seriesId: string, subjectIds: number[], sizes: BangumiImageSize[]) {
	return API.post<any, BangumiImageDownloadResult>(`${ServerRoot.DATA}/series/${seriesId}/images/download`, {
		subjectIds,
		sizes,
	});
}

/**
 * 独立检索：新建抽屉的「选番」步骤。
 *
 * 与同步用的 `match` 分开：那条以已存在的系列为作用域，这条从用户输入出发，
 * 没有 `seriesId` 可传。两个端点都只读，抽屉可以反复查询（服务端另有 40 次/10 分钟）。
 */
export function searchBangumi(input: BangumiDiscoverSearchInput) {
	return API.post<any, BangumiDiscoverSearchResult>(`${ServerRoot.DATA}/bangumi/search`, input);
}

/** 条目详情：确认页要展示的简介与封面各尺寸标签 */
export function getBangumiSubjects(subjectIds: number[]) {
	return API.post<any, BangumiDiscoverSubject[]>(`${ServerRoot.DATA}/bangumi/subjects`, { subjectIds });
}
