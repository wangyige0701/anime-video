/**
 * Bangumi 搜索页的临时缓存。
 *
 * 「按页数搜索」天然会重复：把 3 页调成 2 页再匹配、同一部作品点了两次「重新匹配」、
 * 或者几个系列共用同一个名字时，`关键词 × offset` 的请求大量重合。上游单次实测 2–11s，
 * 重复请求纯粹浪费时间和配额。
 *
 * 设计约束：
 * - **只缓存成功的整页**（HTTP 200 且有 body），失败与空响应都不进缓存；
 * - 键包含完整 URL（地址 + limit + offset）与关键词，所以换地址、改页大小都会自然失效；
 * - 进程内、有时限（`SEARCH_CACHE_TTL_MS`）、有条数上限（LRU），不落盘、不跨重启；
 * - 返回值视为只读：调用方只做拼接，不改数组内容。
 */
import { isUndefined } from '@wang-yige/utils';
import type { BangumiSubjectSummary } from './types';

/** 存活时间：一次同步操作最多几分钟，再长就容易拿旧结果掩盖上游变化 */
export const SEARCH_CACHE_TTL_MS = 10 * 60 * 1000;

/** 条目上限：关键词 × 页通常几十条，200 足够覆盖连续几次匹配 */
const SEARCH_CACHE_MAX_ENTRIES = 200;

export interface CachedSearchPage {
	data: BangumiSubjectSummary[];
	total: number;
}

interface CacheEntry extends CachedSearchPage {
	expiresAt: number;
}

const store = new Map<string, CacheEntry>();

/**
 * 缓存键。
 *
 * 用完整 URL 而不是「关键词 + offset」：URL 里已经带上了地址、`limit`、`offset`，
 * 任何一个变了都应该是另一个缓存条目，否则改单页条数后会读到旧尺寸的页。
 */
export function searchCacheKey(url: string, keyword: string) {
	return `${url}|${keyword}`;
}

/** 读一页缓存；过期条目顺手删掉，命中后挪到队尾维持 LRU 顺序 */
export function readCachedSearchPage(key: string): CachedSearchPage | null {
	const entry = store.get(key);
	if (!entry) {
		return null;
	}
	if (entry.expiresAt <= Date.now()) {
		store.delete(key);
		return null;
	}
	store.delete(key);
	store.set(key, entry);
	return { data: entry.data, total: entry.total };
}

/** 写一页缓存；超上限时淘汰最久未使用的条目 */
export function writeCachedSearchPage(key: string, page: CachedSearchPage) {
	store.delete(key);
	store.set(key, { data: page.data, total: page.total, expiresAt: Date.now() + SEARCH_CACHE_TTL_MS });
	while (store.size > SEARCH_CACHE_MAX_ENTRIES) {
		const oldest = store.keys().next().value;
		if (isUndefined(oldest)) {
			break;
		}
		store.delete(oldest);
	}
}

/**
 * 清空缓存。
 *
 * 生产路径不需要调用：键里已经带上地址与 `limit`/`offset`，改配置自然读到新键；
 * 这个入口只给用例做隔离，不要为了「设置保存后清缓存」再加一处调用。
 */
export function clearSearchCache() {
	store.clear();
}

/** 当前条目数：只给测试与排查用，业务不要依赖它 */
export function searchCacheSize() {
	return store.size;
}
