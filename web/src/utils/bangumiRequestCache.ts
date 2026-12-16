/**
 * Bangumi 原始响应数据的前端会话缓存。
 *
 * 重新匹配 / 重新对齐只需把补充说明带过去重走模型分析，Bangumi 数据沿用此前已取回的一份：
 * - 第 1 步重新匹配复用 `MatchResult.searchRequests` 里的成功搜索页（同关键词同 offset）；
 * - 第 2/3 步重新对齐复用 `PreviewResult.subjectRequests` 里的成功条目详情与全部剧集；
 * - 只有回到第 1 步新增条目（或扩大关键词 / 页数）时，缺失部分才让服务端再次请求 Bangumi。
 *
 * 只存在当前 CSR 页面生命周期内（模块级 Map + 响应式计数），不落库、不跨标签页，刷新页面即清空；
 * 页面内关闭对话框、切到其它系列再回来仍能复用。两个容器都设上限并按 LRU 淘汰：每次写入或命中
 * 都把该项提升到最近使用端，超过上限才移除最久未用的一项。缓存对象不做深拷贝：请求 JSON
 * 序列化时自然副本化，调用方不要原地改写。
 */
import { isUndefined } from '@wang-yige/utils';
import { reactive } from 'vue';
import { BANGUMI_SEARCH_PAGE_SIZE, normalizeBangumiSearchPages } from '~shared/bangumi-search';
import type {
	BangumiRawEpisode,
	BangumiRawSubject,
	BangumiSearchPageCache,
	BangumiSearchRequest,
	BangumiSubjectCache,
	BangumiSubjectRequest,
} from '@/@types/bangumi-sync';

/** 缓存上限：搜索页按关键词 × 页数增长，200 页足够覆盖连续操作；条目 100 个足够跨几次系列切换 */
export const BANGUMI_REQUEST_CACHE_LIMITS = {
	searchPages: 200,
	subjects: 100,
} as const;

/**
 * 页面会话级 LRU 容器。
 *
 * Map 的迭代顺序（旧 → 新）就是最近使用顺序：`set` 与 `get` 命中都先删除再插入，
 * 把该项提到末尾；超出容量时从队首淘汰最久未用项。`peek` 只读不提升，扫描时用来
 * 先判断条件，避免把未命中的项也挪到最近使用端。
 */
function createLruStore<K, V>(limit: number) {
	const entries = new Map<K, V>();
	const touch = (key: K, value: V) => {
		entries.delete(key);
		entries.set(key, value);
	};
	return {
		get(key: K): V | undefined {
			const value = entries.get(key);
			if (!isUndefined(value)) {
				touch(key, value);
			}
			return value;
		},
		peek(key: K): V | undefined {
			return entries.get(key);
		},
		set(key: K, value: V) {
			touch(key, value);
			while (entries.size > limit) {
				const oldest = entries.keys().next();
				if (oldest.done) {
					break;
				}
				entries.delete(oldest.value);
			}
		},
		keys(): K[] {
			return [...entries.keys()];
		},
		clear() {
			entries.clear();
		},
		get size() {
			return entries.size;
		},
	};
}

const searchPages = createLruStore<string, BangumiSearchPageCache>(BANGUMI_REQUEST_CACHE_LIMITS.searchPages);
const subjects = createLruStore<number, BangumiSubjectCache>(BANGUMI_REQUEST_CACHE_LIMITS.subjects);

/** 面板展示与「清除缓存」按钮状态用的响应式计数；写入、淘汰、清空后同步 */
export const bangumiRequestCacheStats = reactive({
	searchPages: 0,
	subjects: 0,
	/** 每次缓存内容变化（写入 / 淘汰 / 清空）递增，供依赖缓存的只读计算触发更新 */
	revision: 0,
});

function syncCacheStats() {
	bangumiRequestCacheStats.searchPages = searchPages.size;
	bangumiRequestCacheStats.subjects = subjects.size;
	bangumiRequestCacheStats.revision++;
}

function searchKey(keyword: string, offset: number) {
	return `${keyword}|${offset}`;
}

/**
 * 搜索页行只保留匹配与数据面板会用到的字段。
 *
 * 上游搜索行还带标签、评分、简介等大段字段，但匹配只需要 id / 名称 / 日期 / 话数 / 平台，
 * 数据面板展示的也是这几项；裁掉其余字段后，回传缓存的请求体不会随关键词数量膨胀。
 */
function compactSearchRow(row: BangumiRawSubject): BangumiRawSubject {
	const compact: BangumiRawSubject = {
		id: row.id,
		name: row.name,
		name_cn: row.name_cn ?? '',
	};
	if (row.date) {
		compact.date = row.date;
	}
	if (typeof row.eps === 'number') {
		compact.eps = row.eps;
	}
	if (row.platform) {
		compact.platform = row.platform;
	}
	return compact;
}

/** 记下匹配响应里的成功搜索页（失败页下次仍会重新请求）；写入同样提升为最近使用 */
export function rememberSearchRequests(requests: BangumiSearchRequest[]) {
	for (const request of requests) {
		if (!request.ok) {
			continue;
		}
		searchPages.set(searchKey(request.keyword, request.offset), {
			keyword: request.keyword,
			offset: request.offset,
			total: request.total,
			data: request.data.map(compactSearchRow),
		});
	}
	syncCacheStats();
}

/**
 * 当前关键词 / 页数下可能命中的缓存页键（只读，不改变 LRU 顺序）。
 *
 * 传入页数时按「页数 × 单页条数」过滤 offset，用户调小页数后不会把用不到的后页算进来；
 * 没有可匹配关键词时返回全部（服务端仍只按自己解析出的关键词页命中），保证标题为空、
 * 改走目录名检索时缓存也能命中。
 */
function matchingSearchKeys(keywords: string[], pages?: number): string[] {
	const wanted = new Set(keywords.map((keyword) => keyword.trim()).filter(Boolean));
	const maxOffset = isUndefined(pages)
		? Number.POSITIVE_INFINITY
		: normalizeBangumiSearchPages(pages) * BANGUMI_SEARCH_PAGE_SIZE;
	const keys: string[] = [];
	for (const key of searchPages.keys()) {
		const page = searchPages.peek(key);
		if (!page || page.offset >= maxOffset) {
			continue;
		}
		if (wanted.size && !wanted.has(page.keyword)) {
			continue;
		}
		keys.push(key);
	}
	return keys;
}

/** 本次检索参数能命中的搜索页数量（含只命中部分页的情况）；供面板决定是否显示清除入口，不提升 LRU */
export function countSearchCacheHits(keywords: string[], pages?: number): number {
	return matchingSearchKeys(keywords, pages).length;
}

/**
 * 取出本次可能用到的搜索页。
 *
 * 只回传这些关键词的页：别的关键词、别的系列留下的缓存不往请求里塞，控制请求体大小。
 * 命中（将随请求回传）的页按 `get` 提升为最近使用；缺失的页不在结果里，由服务端补请求。
 */
export function searchCacheFor(keywords: string[], pages?: number): BangumiSearchPageCache[] {
	const hits: BangumiSearchPageCache[] = [];
	for (const key of matchingSearchKeys(keywords, pages)) {
		const hit = searchPages.get(key);
		if (hit) {
			hits.push(hit);
		}
	}
	return hits;
}

/** 记下预览响应里的成功条目（详情与剧集都取到的才缓存）；写入同样提升为最近使用 */
export function rememberSubjectRequests(requests: BangumiSubjectRequest[]) {
	for (const request of requests) {
		if (!request.ok || !request.detail || request.detail.id !== request.subjectId) {
			continue;
		}
		subjects.set(request.subjectId, {
			subjectId: request.subjectId,
			detail: request.detail,
			episodes: request.episodes,
		});
	}
	syncCacheStats();
}

/** 本次映射涉及的条目里能命中的缓存数量；供面板决定是否显示清除入口，不提升 LRU */
export function countSubjectCacheHits(subjectIds: number[]): number {
	let count = 0;
	for (const subjectId of new Set(subjectIds)) {
		if (!isUndefined(subjects.peek(subjectId))) {
			count++;
		}
	}
	return count;
}

/** 按本次映射涉及的条目取可回传的缓存；新增条目不在其中，由服务端补请求，命中即提升为最近使用 */
export function subjectCacheFor(subjectIds: number[]): BangumiSubjectCache[] {
	const result: BangumiSubjectCache[] = [];
	for (const subjectId of new Set(subjectIds)) {
		const hit = subjects.get(subjectId);
		if (hit) {
			result.push(hit);
		}
	}
	return result;
}

/** 手动清空全部会话缓存：面板的「清除缓存」调用，单测也用它隔离；之后重新匹配 / 对齐会重新请求 Bangumi */
export function clearBangumiRequestCache() {
	searchPages.clear();
	subjects.clear();
	syncCacheStats();
}
