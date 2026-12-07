/**
 * Bangumi v0 API 客户端。
 *
 * 只读接口，不需要 token；但 Bangumi 会拒绝没有自定义 User-Agent 的请求，
 * 所以 UA 必须来自配置而不是 Node 默认值。
 */
import { Status } from '~shared/http-status';
import { BANGUMI_SEARCH_PAGE_SIZE } from '~shared/bangumi-search';
import { ApiError } from '~server/src/error';
import { resolveBangumiConfig } from './config';
import { isBangumiConfigured, readSettings } from '~server/src/settings/store';
import { requestJsonWithRetry } from '../http';
import { readCachedSearchPage, searchCacheKey, writeCachedSearchPage } from './search-cache';
import type { BangumiEpisodePage, BangumiSearchResponse, BangumiSubjectSummary } from './types';

/** 动画条目在 Bangumi 里的 type 值 */
const SUBJECT_TYPE_ANIME = 2;

/**
 * 上游失败的统一错误。
 *
 * `ApiError` 第二个参数是响应体、第三个才是 `Error.message`，两处都传同一句，
 * 前端能拿到原因，日志也有可读消息。
 */
function upstreamError(message: string) {
	return new ApiError(Status.BadGateway, message, message);
}

/**
 * 取出「地址、UA、超时、代理」这一组同源请求参数。
 *
 * 四项必须来自同一份设置快照：分别读取时，用户恰好保存设置会拼出「新地址 + 旧 UA」这类组合。
 * 未配置地址时直接给出可操作提示，而不是把请求发到一个相对路径上。
 */
async function endpoint(path: string) {
	const settings = await readSettings();
	if (!isBangumiConfigured(settings)) {
		const message = '未配置 Bangumi 接口地址，请到 设置 → Bangumi 填写';
		throw new ApiError(Status.ServiceUnavailable, message, message);
	}
	const config = resolveBangumiConfig(settings.bangumi);
	return {
		url: `${config.baseUrl}${path}`,
		headers: { 'User-Agent': config.userAgent },
		timeout: config.timeout,
		proxy: config.proxy,
	};
}

/** 搜索的一页：条目与命中总数（用于判断还要不要翻页） */
export interface BangumiSearchPage {
	data: BangumiSubjectSummary[];
	total: number;
}

/**
 * 搜索请求的路径。
 *
 * `limit` 显式传入且由本项目固定（`BANGUMI_SEARCH_PAGE_SIZE`）：页大小不受上游默认值摆布，
 * 「每页几条」和「翻几页」才是同一套可预期的算术。`offset` 必须按页号 × 页大小推进，
 * 不能靠上一页实际返回的条数算——那样一旦上游多给/少给，步长就和页大小脱钩了。
 * 两个参数都必须放 query：放 body 会被上游忽略，永远返回第一页。
 */
export function buildSearchPath(offset = 0) {
	return `/v0/search/subjects?limit=${BANGUMI_SEARCH_PAGE_SIZE}&offset=${offset}`;
}

export type BangumiSearchSort = 'match' | 'heat' | 'rank' | 'score';

/**
 * 一次搜索的查询条件。
 *
 * `keyword` 与 `airDate` 至少有一个：只有日期区间时列出该季度新番（创建抽屉首屏），
 * 只有关键词时是常规检索。两者都给时按上游语义「在该区间内搜这个关键词」。
 */
export interface BangumiSearchQuery {
	keyword?: string;
	/** 首播日期区间，`YYYY-MM-DD`；`to` 是开区间上界 */
	airDate?: { from: string; to: string };
	sort?: BangumiSearchSort;
}

/** 查询条件的稳定签名：进入缓存键，保证「当季」与「关键词」不会互相命中 */
export function searchQuerySignature(query: BangumiSearchQuery) {
	return [query.keyword ?? '', query.airDate?.from ?? '', query.airDate?.to ?? '', query.sort ?? ''].join('|');
}

/**
 * 搜索动画条目的一页。
 *
 * 同时用中文名和日文名各搜一次由调用方决定；这里只负责单次查询。
 * 页大小固定为 `BANGUMI_SEARCH_PAGE_SIZE`，调用方只需要给 `offset`（见 `buildSearchPath()`）。
 * **上游失败一律抛 `ApiError`**（非 200、body 无法解析、网络层失败）：静默返回空页会让
 * 「这个关键词被限流了」看起来和「这个名字没有结果」一模一样，候选少了一批也没人知道。
 * 是否继续用其它关键词搜由调用方决定（`searchCandidates()` 会收集失败并降级为告警）。
 */
export async function searchSubjectPage(query: BangumiSearchQuery, offset = 0): Promise<BangumiSearchPage> {
	const { url, headers, timeout, proxy } = await endpoint(buildSearchPath(offset));
	// 同一查询的同一页在多次操作里高度重复（调页数后重搜、连续重新匹配），命中就不发请求
	const cacheKey = searchCacheKey(url, searchQuerySignature(query));
	const cached = readCachedSearchPage(cacheKey);
	if (cached) {
		return cached;
	}
	const keyword = query.keyword?.trim();
	const response = await requestJsonWithRetry<BangumiSearchResponse>(url, {
		method: 'POST',
		headers,
		timeout,
		proxy,
		body: {
			// 关键词为空时不能传空串：上游会当成「搜空关键词」，返回全站随机结果
			...(keyword ? { keyword } : {}),
			// 日期区间是**字符串数组**（`[">=2026-10-01", "<2027-01-01"]`），不是对象：
			// 上游对 `air_date` 的解析是 `[]string`，传 `{ '>=': x }` 会直接 400
			// （已用真实请求核对，设计文档里的对象写法是错的）
			...(query.airDate
				? {
						filter: {
							type: [SUBJECT_TYPE_ANIME],
							air_date: [`>=${query.airDate.from}`, `<${query.airDate.to}`],
						},
					}
				: { filter: { type: [SUBJECT_TYPE_ANIME] } }),
			...(query.sort ? { sort: query.sort } : {}),
		},
	});
	if (response.status !== 200) {
		throw upstreamError(`Bangumi 搜索接口返回 HTTP ${response.status}`);
	}
	if (!response.data) {
		throw upstreamError('Bangumi 搜索接口返回了无法解析的内容');
	}
	const page = { data: response.data.data ?? [], total: response.data.total ?? 0 };
	writeCachedSearchPage(cacheKey, page);
	return page;
}

/** 关键词检索（同步流程的入口）：只关心中文名/原名各搜一次，不带日期与排序 */
export function searchSubjects(keyword: string, offset = 0) {
	return searchSubjectPage({ keyword }, offset);
}

/** 取条目详情；不存在时返回 null，由调用方决定是跳过还是报错 */
export async function getSubject(subjectId: number): Promise<BangumiSubjectSummary | null> {
	const { url, headers, timeout, proxy } = await endpoint(`/v0/subjects/${subjectId}`);
	const response = await requestJsonWithRetry<BangumiSubjectSummary>(url, {
		headers,
		timeout,
		proxy,
	});
	if (response.status === 404) {
		return null;
	}
	if (response.status !== 200 || !response.data) {
		throw upstreamError(`Bangumi 条目 ${subjectId} 读取失败（HTTP ${response.status}）`);
	}
	return response.data;
}

/** Bangumi v0 的分页上限；传更大的值不会返回更多，只会多一次空翻页 */
const EPISODES_PAGE_SIZE = 100;

/**
 * 取条目的全部剧集。
 *
 * 单页取 100：这是 Bangumi v0 的上限，传更大也只按 100 返回，只会让代码误以为
 * 一页能取 200 而多翻一轮。仍按返回的 total 判断是否翻页，避免长篇条目被截断后
 * 静默产出错误的集映射。
 */
export async function getSubjectEpisodes(subjectId: number): Promise<BangumiEpisodePage['data']> {
	const episodes: BangumiEpisodePage['data'] = [];
	let offset = 0;
	for (;;) {
		const { url, headers, timeout, proxy } = await endpoint(
			`/v0/episodes?subject_id=${subjectId}&limit=${EPISODES_PAGE_SIZE}&offset=${offset}`,
		);
		const response = await requestJsonWithRetry<BangumiEpisodePage>(url, {
			headers,
			timeout,
			proxy,
		});
		if (response.status !== 200 || !response.data) {
			throw upstreamError(`Bangumi 条目 ${subjectId} 剧集读取失败（HTTP ${response.status}）`);
		}
		const page = response.data.data ?? [];
		episodes.push(...page);
		offset += page.length;
		if (!page.length || offset >= (response.data.total ?? 0)) {
			break;
		}
	}
	return episodes;
}
