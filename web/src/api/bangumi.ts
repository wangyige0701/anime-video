import type {
	BangumiApplyInput,
	BangumiApplyResult,
	BangumiMatchResult,
	BangumiPreviewResult,
	BangumiSearchProgress,
} from '@/@types/bangumi-sync';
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
	/** 额外纳入搜索的合并成员标题：逐个勾选，空数组表示只搜主系列 */
	memberKeywords?: string[];
}

export function matchBangumi(seriesId: string, options: BangumiMatchOptions = {}) {
	const body = {
		...(options.hint ? { hint: options.hint } : {}),
		...(options.searchPages ? { searchPages: options.searchPages } : {}),
		// 只在真的选了成员时才带：默认值由服务端决定，前端不重复表达「空」
		...(options.memberKeywords?.length ? { memberKeywords: options.memberKeywords } : {}),
	};
	return API.post<any, BangumiMatchResult>(
		`${ServerRoot.DATA}/series/${seriesId}/bangumi/match`,
		Object.keys(body).length ? body : null,
		{},
	);
}

/**
 * 匹配进行中的检索进度。
 *
 * `match` 是同步请求，中间状态只能轮询拿；没有进度（未开始或已结束）时返回 `null`。
 * 这是纯读接口，失败不该影响主流程，调用方自己吞掉异常。
 */
export function getMatchProgress(seriesId: string) {
	return API.get<any, BangumiSearchProgress | null>(
		`${ServerRoot.DATA}/series/${seriesId}/bangumi/match/progress`,
		{},
	);
}

/** 按确认的季映射拉取详情，生成待确认的变更；`hint` 用于重新对齐文件与官方集 */
export function previewBangumi(
	seriesId: string,
	seasons: Array<{ seasonId: string; subjectIds: number[] }>,
	hint?: string,
) {
	return API.post<any, BangumiPreviewResult>(`${ServerRoot.DATA}/series/${seriesId}/bangumi/preview`, {
		seasons,
		...(hint ? { hint } : {}),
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
