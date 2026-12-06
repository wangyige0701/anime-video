import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	SEARCH_CACHE_TTL_MS,
	clearSearchCache,
	readCachedSearchPage,
	searchCacheKey,
	searchCacheSize,
	writeCachedSearchPage,
} from '~server/src/integrations/bangumi/search-cache';
import type { BangumiSubjectSummary } from '~server/src/integrations/bangumi/types';

function page(ids: number[], total = ids.length) {
	const data: BangumiSubjectSummary[] = ids.map((id) => ({ id, name: `s-${id}`, name_cn: '' }));
	return { data, total };
}

const URL_A = '/v0/search/subjects?limit=10&offset=0';

describe('搜索页缓存', () => {
	beforeEach(() => {
		clearSearchCache();
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-12-06T12:00:00Z'));
	});

	afterEach(() => {
		clearSearchCache();
		vi.useRealTimers();
	});

	it('写入后能按同一个键读到同一页', () => {
		const key = searchCacheKey(URL_A, '进击的巨人');
		writeCachedSearchPage(key, page([1, 2, 3]));
		const cached = readCachedSearchPage(key)!;
		expect(cached.data.map((item) => item.id)).toEqual([1, 2, 3]);
		expect(cached.total).toBe(3);
	});

	it('键包含关键词与完整 URL，任一不同就是另一条', () => {
		const first = searchCacheKey(URL_A, 'A');
		writeCachedSearchPage(first, page([1]));
		expect(readCachedSearchPage(searchCacheKey(URL_A, 'B'))).toBeNull();
		expect(readCachedSearchPage(searchCacheKey(`${URL_A.slice(0, -1)}10`, 'A'))).toBeNull();
	});

	it('超过存活时间后失效', () => {
		const key = searchCacheKey(URL_A, 'A');
		writeCachedSearchPage(key, page([1]));
		vi.setSystemTime(Date.now() + SEARCH_CACHE_TTL_MS - 1);
		expect(readCachedSearchPage(key)).not.toBeNull();

		vi.setSystemTime(Date.now() + 2);
		expect(readCachedSearchPage(key)).toBeNull();
		// 过期条目读一次就删掉，不留垃圾
		expect(searchCacheSize()).toBe(0);
	});

	it('超出条目上限时按 LRU 淘汰', () => {
		for (let index = 0; index < 200; index++) {
			writeCachedSearchPage(searchCacheKey(URL_A, `k${index}`), page([index]));
		}
		expect(searchCacheSize()).toBe(200);

		// 重新读一次 k0，让它变成最近使用
		readCachedSearchPage(searchCacheKey(URL_A, 'k0'));
		writeCachedSearchPage(searchCacheKey(URL_A, 'k200'), page([200]));

		expect(searchCacheSize()).toBe(200);
		expect(readCachedSearchPage(searchCacheKey(URL_A, 'k0'))).not.toBeNull();
		expect(readCachedSearchPage(searchCacheKey(URL_A, 'k1'))).toBeNull();
	});

	it('clear 之后全部失效', () => {
		writeCachedSearchPage(searchCacheKey(URL_A, 'A'), page([1]));
		clearSearchCache();
		expect(searchCacheSize()).toBe(0);
	});
});
