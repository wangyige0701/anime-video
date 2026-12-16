import { beforeEach, describe, expect, it } from 'vitest';
import type { BangumiSearchRequest, BangumiSubjectRequest } from '@/@types/bangumi-sync';
import {
	BANGUMI_REQUEST_CACHE_LIMITS,
	bangumiRequestCacheStats,
	clearBangumiRequestCache,
	countSearchCacheHits,
	countSubjectCacheHits,
	rememberSearchRequests,
	rememberSubjectRequests,
	searchCacheFor,
	subjectCacheFor,
} from '@/utils/bangumiRequestCache';

/**
 * Bangumi 原始响应数据的前端会话缓存：
 * - 重新匹配复用成功搜索页、重新对齐复用成功条目，失败请求与非法数据不缓存；
 * - 会话内常驻、命中提升为最近使用、超限淘汰最久未用项；
 * - 支持手动清空并同步面板计数。
 */

const detail = {
	id: 111,
	name: '某动画',
	name_cn: '某动画 中文',
	type: 2,
	platform: 'TV',
};

const episodes = [
	{ id: 1, subject_id: 111, type: 0, sort: 1, ep: 1, name: '', name_cn: '第1话', airdate: '2024-01-01' },
];

function searchRequest(overrides: Partial<BangumiSearchRequest> = {}): BangumiSearchRequest {
	return {
		keyword: '某动画',
		page: 1,
		offset: 0,
		ok: true,
		total: 2,
		data: [
			{
				id: 1,
				name: '某动画',
				name_cn: '某动画 中文',
				date: '2024-01-01',
				eps: 12,
				platform: 'TV',
				summary: '不应回传的大段字段',
				tags: [{ name: '奇幻', count: 100 }],
			},
		],
		...overrides,
	};
}

function subjectRequest(overrides: Partial<BangumiSubjectRequest> = {}): BangumiSubjectRequest {
	return {
		subjectId: 111,
		ok: true,
		detail,
		episodes,
		...overrides,
	};
}

/** 生成指定 id 的成功条目请求：用于填满缓存验证 LRU 淘汰 */
function subjectRequestOf(id: number): BangumiSubjectRequest {
	return {
		subjectId: id,
		ok: true,
		detail: { ...detail, id },
		episodes: [],
	};
}

beforeEach(() => {
	clearBangumiRequestCache();
});

describe('搜索页缓存', () => {
	it('记录成功页并只回传面板/匹配需要的字段', () => {
		rememberSearchRequests([searchRequest()]);
		const cached = searchCacheFor(['某动画']);

		expect(cached).toEqual([
			{
				keyword: '某动画',
				offset: 0,
				total: 2,
				data: [{ id: 1, name: '某动画', name_cn: '某动画 中文', date: '2024-01-01', eps: 12, platform: 'TV' }],
			},
		]);
		expect(bangumiRequestCacheStats.searchPages).toBe(1);
	});

	it('按本次关键词筛选，别的关键词的缓存不回传', () => {
		rememberSearchRequests([searchRequest(), searchRequest({ keyword: '第二季', offset: 10, page: 2, total: 1 })]);
		expect(searchCacheFor(['第二季']).map((page) => [page.keyword, page.offset])).toEqual([['第二季', 10]]);
		// 没有可匹配关键词时退回全部，避免标题为空走目录名检索时缓存完全失效
		expect(searchCacheFor([])).toHaveLength(2);
	});

	it('按页数过滤回传的搜索页，不把用不到的后页带进请求', () => {
		rememberSearchRequests([searchRequest(), searchRequest({ offset: 10, page: 2, total: 2 })]);
		expect(
			searchCacheFor(['某动画'], 1)
				.map((page) => page.offset)
				.sort((a, b) => a - b),
		).toEqual([0]);
		expect(
			searchCacheFor(['某动画'], 2)
				.map((page) => page.offset)
				.sort((a, b) => a - b),
		).toEqual([0, 10]);
	});

	it('命中后提升为最近使用，超限时淘汰最久未用的一页', () => {
		const max = BANGUMI_REQUEST_CACHE_LIMITS.searchPages;
		rememberSearchRequests(Array.from({ length: max }, (_, index) => searchRequest({ keyword: `词${index}` })));
		expect(bangumiRequestCacheStats.searchPages).toBe(max);

		// 命中「词0」并提升到最近使用端，之后新增一页应淘汰最旧的「词1」
		expect(searchCacheFor(['词0']).map((page) => page.keyword)).toEqual(['词0']);
		rememberSearchRequests([searchRequest({ keyword: '新词' })]);

		expect(bangumiRequestCacheStats.searchPages).toBe(max);
		expect(searchCacheFor(['词1'])).toEqual([]);
		expect(searchCacheFor(['词0']).map((page) => page.keyword)).toEqual(['词0']);
	});

	it('失败页不缓存，下次仍由服务端重新请求', () => {
		rememberSearchRequests([
			searchRequest({ ok: false, total: 0, error: 'HTTP 503', data: [] }),
			searchRequest({ offset: 10, page: 2 }),
		]);
		expect(searchCacheFor(['某动画']).map((page) => page.offset)).toEqual([10]);
		expect(bangumiRequestCacheStats.searchPages).toBe(1);
	});
});

describe('条目缓存', () => {
	it('记录成功条目的详情与全部原始剧集', () => {
		rememberSubjectRequests([subjectRequest()]);
		expect(subjectCacheFor([111])).toEqual([{ subjectId: 111, detail, episodes }]);
		expect(bangumiRequestCacheStats.subjects).toBe(1);
	});

	it('只回传本次映射用到的条目，新增条目不在结果里', () => {
		rememberSubjectRequests([subjectRequest()]);
		expect(subjectCacheFor([111, 222]).map((item) => item.subjectId)).toEqual([111]);
		expect(subjectCacheFor([222])).toEqual([]);
	});

	it('失败请求与详情不对应的条目不缓存', () => {
		rememberSubjectRequests([
			subjectRequest({ ok: false, error: 'HTTP 503', detail: null, episodes: [] }),
			subjectRequest({ subjectId: 333, detail: { ...detail, id: 111 } }),
		]);
		expect(subjectCacheFor([111, 333])).toEqual([]);
		expect(bangumiRequestCacheStats.subjects).toBe(0);
	});

	it('命中后提升为最近使用，超限时淘汰最久未用的条目', () => {
		const max = BANGUMI_REQUEST_CACHE_LIMITS.subjects;
		rememberSubjectRequests(Array.from({ length: max }, (_, index) => subjectRequestOf(index + 1)));
		expect(bangumiRequestCacheStats.subjects).toBe(max);

		// 命中条目 1 并提升到最近使用端，之后新增条目应淘汰最旧的条目 2
		expect(subjectCacheFor([1]).map((item) => item.subjectId)).toEqual([1]);
		rememberSubjectRequests([subjectRequestOf(101)]);

		expect(bangumiRequestCacheStats.subjects).toBe(max);
		expect(subjectCacheFor([2])).toEqual([]);
		expect(subjectCacheFor([1]).map((item) => item.subjectId)).toEqual([1]);
	});
});

describe('手动清除', () => {
	it('清空两类缓存并同步响应式计数', () => {
		rememberSearchRequests([searchRequest()]);
		rememberSubjectRequests([subjectRequest()]);
		expect(bangumiRequestCacheStats.searchPages).toBe(1);
		expect(bangumiRequestCacheStats.subjects).toBe(1);

		clearBangumiRequestCache();
		expect(bangumiRequestCacheStats.searchPages).toBe(0);
		expect(bangumiRequestCacheStats.subjects).toBe(0);
		expect(searchCacheFor(['某动画'])).toEqual([]);
		expect(subjectCacheFor([111])).toEqual([]);
	});
});

describe('当前请求可命中缓存计数（面板清除入口判定）', () => {
	it('分页请求只要存在任意一页缓存就算可命中，且按当前关键词与页数过滤', () => {
		rememberSearchRequests([searchRequest(), searchRequest({ offset: 10, page: 2, total: 2 })]);

		expect(countSearchCacheHits(['某动画'], 1)).toBe(1);
		expect(countSearchCacheHits(['某动画'], 2)).toBe(2);
		expect(countSearchCacheHits(['别的关键词'], 2)).toBe(0);
	});

	it('条目缓存只统计本次映射涉及的条目', () => {
		rememberSubjectRequests([subjectRequest(), subjectRequestOf(222)]);
		expect(countSubjectCacheHits([111, 222, 333])).toBe(2);
		expect(countSubjectCacheHits([333])).toBe(0);
	});

	it('只读计数不会提升 LRU 顺序', () => {
		const max = BANGUMI_REQUEST_CACHE_LIMITS.searchPages;
		rememberSearchRequests(Array.from({ length: max }, (_, index) => searchRequest({ keyword: `词${index}` })));

		// 只查询「词0」而不取回，不应把最旧的它提升到最近使用端
		expect(countSearchCacheHits(['词0'])).toBe(1);
		rememberSearchRequests([searchRequest({ keyword: '新词' })]);
		expect(countSearchCacheHits(['词0'])).toBe(0);
	});
});
