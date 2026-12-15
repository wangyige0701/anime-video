import { describe, expect, it } from 'vitest';
import {
	BANGUMI_CUSTOM_KEYWORDS_MAX,
	BANGUMI_KEYWORD_MAX_LENGTH,
	BANGUMI_SEARCH_PAGE_SIZE,
	DEFAULT_BANGUMI_SEARCH_PAGES,
	normalizeBangumiSearchPages,
	normalizeCustomKeywords,
	BANGUMI_SEARCH_PAGES_MAX,
} from '~shared/bangumi-search';
import { Status } from '~shared/http-status';
import { ApiError } from '~server/src/error';
import { collectSubjectPages, searchCandidates, resolveSearchKeywords } from '~server/src/integrations/bangumi/sync';
import type { BangumiSearchRequest } from '~server/src/integrations/bangumi/sync';
import { buildSearchPath } from '~server/src/integrations/bangumi/client';
import { bangumiMatchSchema } from '~server/src/schema/bangumi-sync';

const SIZE = BANGUMI_SEARCH_PAGE_SIZE;

/**
 * 请求路径必须同时带 `limit` 与 `offset`。
 *
 * `limit` 由本项目固定并显式传给上游：`offset` 是「页号 × 页大小」算出来的，
 * 页大小若交给上游默认值，翻页步长就跟着上游漂移。
 */
describe('buildSearchPath', () => {
	it('第一页也显式带 limit 与 offset=0', () => {
		expect(buildSearchPath(0)).toBe(`/v0/search/subjects?limit=${SIZE}&offset=0`);
	});

	it('offset 直接透传，limit 恒为页大小', () => {
		expect(buildSearchPath(SIZE)).toBe(`/v0/search/subjects?limit=${SIZE}&offset=${SIZE}`);
		expect(buildSearchPath(SIZE * 4)).toBe(`/v0/search/subjects?limit=${SIZE}&offset=${SIZE * 4}`);
	});
});

/**
 * 单页条数的红线段言。
 *
 * 旧请求不带 `limit`，上游默认回 10 条，这就是加「搜索范围」之前的候选规模；
 * 把一页改成 20 会让默认配置下的候选与提示词体积直接翻倍（实测多 700 字符/关键词），
 * 而多出来的是剧场版、总篇集这类长尾。要扩大范围应该加页数，不是加单页条数。
 */
describe('BANGUMI_SEARCH_PAGE_SIZE', () => {
	it('一页等于历史默认的 10 条，默认页数下不增加任何候选开销', () => {
		expect(BANGUMI_SEARCH_PAGE_SIZE).toBe(10);
		// 实测上游搜索接口单次最多给 20 条（传 50 也只回 20），超过它没有意义
		expect(BANGUMI_SEARCH_PAGE_SIZE).toBeLessThanOrEqual(20);
	});
});

/** 假上游：按 offset 切片返回，记录每次请求的 offset，便于断言翻没翻页 */
function fakeSearch(total: number) {
	const offsets: number[] = [];
	const fetchPage = async (_keyword: string, offset = 0) => {
		offsets.push(offset);
		const size = BANGUMI_SEARCH_PAGE_SIZE;
		const count = Math.max(0, Math.min(size, total - offset));
		const data = Array.from({ length: count }, (_, index) => ({
			id: offset + index + 1,
			name: `subject-${offset + index + 1}`,
			name_cn: '',
		}));
		return { data, total };
	};
	return { fetchPage, offsets };
}

describe('collectSubjectPages', () => {
	it('默认只取一页', async () => {
		const { fetchPage, offsets } = fakeSearch(45);
		const rows = await collectSubjectPages('关键词', 1, fetchPage);
		expect(rows).toHaveLength(SIZE);
		expect(offsets).toEqual([0]);
	});

	it('按 offset 串行翻页', async () => {
		const { fetchPage, offsets } = fakeSearch(45);
		const rows = await collectSubjectPages('关键词', 2, fetchPage);
		expect(rows).toHaveLength(SIZE * 2);
		expect(offsets).toEqual([0, SIZE]);
		expect(rows[0]!.id).toBe(1);
		expect(rows[SIZE * 2 - 1]!.id).toBe(SIZE * 2);
	});

	it('offset 按页号 × 页大小推进，不依赖上一页返回的条数', async () => {
		const offsets: number[] = [];
		const fetchPage = async (_keyword: string, offset = 0) => {
			offsets.push(offset);
			// 上游永远报不出 total：只能靠步长与「不足一页」判断
			const data = Array.from({ length: SIZE }, (_, index) => ({
				id: offset + index + 1,
				name: `subject-${offset + index + 1}`,
				name_cn: '',
			}));
			return { data, total: 0 };
		};
		const rows = await collectSubjectPages('关键词', 3, fetchPage);
		expect(offsets).toEqual([0, SIZE, SIZE * 2]);
		expect(rows).toHaveLength(SIZE * 3);
	});

	it('命中总数已取完时不再多请求一页', async () => {
		const { fetchPage, offsets } = fakeSearch(SIZE);
		const rows = await collectSubjectPages('关键词', 3, fetchPage);
		expect(rows).toHaveLength(SIZE);
		expect(offsets).toEqual([0]);
	});

	it('末页不满一页时按命中总数停下，不再多翻一次空页', async () => {
		const { fetchPage, offsets } = fakeSearch(SIZE + 5);
		const rows = await collectSubjectPages('关键词', 3, fetchPage);
		expect(rows).toHaveLength(SIZE + 5);
		expect(offsets).toEqual([0, SIZE]);
	});

	it('total 已知时不因某一页返回偏少而提前停', async () => {
		const offsets: number[] = [];
		const fetchPage = async (_keyword: string, offset = 0) => {
			offsets.push(offset);
			// 第一页只给 4 条（上游一次少给），total 说明还有更多
			const size = offset === 0 ? 4 : SIZE;
			const data = Array.from({ length: size }, (_, index) => ({
				id: offset + index + 1,
				name: `subject-${offset + index + 1}`,
				name_cn: '',
			}));
			return { data, total: SIZE * 2 };
		};
		const rows = await collectSubjectPages('关键词', 3, fetchPage);
		expect(offsets).toEqual([0, SIZE, SIZE * 2]);
		expect(rows).toHaveLength(4 + SIZE + SIZE);
	});

	it('上游不报总数时靠「不足一页」停下', async () => {
		const offsets: number[] = [];
		const fetchPage = async (_keyword: string, offset = 0) => {
			offsets.push(offset);
			const data =
				offset === 0
					? Array.from({ length: SIZE }, (_, index) => ({
							id: index + 1,
							name: `subject-${index + 1}`,
							name_cn: '',
						}))
					: [];
			return { data, total: 0 };
		};
		const rows = await collectSubjectPages('关键词', 3, fetchPage);
		expect(rows).toHaveLength(SIZE);
		expect(offsets).toEqual([0, SIZE]);
	});

	it('上游无结果时只请求一次', async () => {
		const { fetchPage, offsets } = fakeSearch(0);
		const rows = await collectSubjectPages('关键词', 5, fetchPage);
		expect(rows).toHaveLength(0);
		expect(offsets).toEqual([0]);
	});

	it('每查完一页报一次进度，末页标记 done', async () => {
		const events: Array<[number, number, boolean]> = [];
		const { fetchPage } = fakeSearch(SIZE + 5);
		const rows = await collectSubjectPages('关键词', 3, fetchPage, (donePages, count, done) =>
			events.push([donePages, count, done]),
		);
		expect(rows).toHaveLength(SIZE + 5);
		expect(events).toEqual([
			[1, SIZE, false],
			[2, SIZE + 5, true],
		]);
	});

	it('页数用完时最后一页也标 done，即使没有取满 total', async () => {
		const events: Array<[number, number, boolean]> = [];
		const offsets: number[] = [];
		const fetchPage = async (_keyword: string, offset = 0) => {
			offsets.push(offset);
			const data = Array.from({ length: SIZE }, (_, index) => ({
				id: offset + index + 1,
				name: `subject-${offset + index + 1}`,
				name_cn: '',
			}));
			return { data, total: 0 };
		};
		await collectSubjectPages('关键词', 2, fetchPage, (donePages, count, done) =>
			events.push([donePages, count, done]),
		);
		expect(offsets).toEqual([0, SIZE]);
		expect(events).toEqual([
			[1, SIZE, false],
			[2, SIZE * 2, true],
		]);
	});

	it('每页成功响应都记录原始行与总数（不去重、不截断）', async () => {
		const requests: BangumiSearchRequest[] = [];
		const { fetchPage } = fakeSearch(SIZE + 5);
		await collectSubjectPages('关键词', 3, fetchPage, void 0, (request) => requests.push(request));

		expect(requests).toHaveLength(2);
		expect(requests[0]).toMatchObject({ keyword: '关键词', page: 1, offset: 0, ok: true, total: SIZE + 5 });
		expect(requests[0]!.data).toHaveLength(SIZE);
		expect(requests[0]!.data[0]!.id).toBe(1);
		expect(requests[1]).toMatchObject({ page: 2, offset: SIZE, ok: true, total: SIZE + 5 });
		expect(requests[1]!.data).toHaveLength(5);
		expect(requests[1]!.error).toBeUndefined();
	});

	it('搜索失败也记录一条并保留失败原因', async () => {
		const requests: BangumiSearchRequest[] = [];
		const fetchPage = async () => {
			throw new ApiError(Status.BadGateway, 'Bangumi 搜索接口返回 HTTP 503', 'Bangumi 搜索接口返回 HTTP 503');
		};
		await expect(
			collectSubjectPages('关键词', 2, fetchPage, void 0, (request) => requests.push(request)),
		).rejects.toThrow('HTTP 503');
		expect(requests).toHaveLength(1);
		expect(requests[0]).toMatchObject({ keyword: '关键词', page: 1, offset: 0, ok: false, total: 0, data: [] });
		expect(requests[0]!.error).toContain('HTTP 503');
	});
});

describe('searchCandidates', () => {
	/** 假上游：按关键词给互不相同的 id，便于断言去重与请求次数 */
	function fakeFetch(calls: Array<{ keyword: string; offset: number }>) {
		return async (keyword: string, offset = 0) => {
			calls.push({ keyword, offset });
			const base = keyword === 'A' ? 0 : 1000;
			const data = Array.from({ length: SIZE }, (_, index) => ({
				id: base + offset + index + 1,
				name: `${keyword}-${offset + index + 1}`,
				name_cn: '',
			}));
			return { data, total: SIZE * 2 };
		};
	}

	it('把页数传到每个关键词，每关键词按页号取 offset', async () => {
		const calls: Array<{ keyword: string; offset: number }> = [];
		const candidates = await searchCandidates(['A', 'B'], 2, fakeFetch(calls));

		expect(candidates).toHaveLength(SIZE * 4);
		// 两个关键词各查两页，offset 分别是 0 与 SIZE
		expect(calls.filter((item) => item.keyword === 'A').map((item) => item.offset)).toEqual([0, SIZE]);
		expect(calls.filter((item) => item.keyword === 'B').map((item) => item.offset)).toEqual([0, SIZE]);
	});

	it('默认只查一页，并带上关键词名报进度', async () => {
		const calls: Array<{ keyword: string; offset: number }> = [];
		const events: Array<{ keyword: string; donePages: number }> = [];
		await searchCandidates(['A', 'B'], DEFAULT_BANGUMI_SEARCH_PAGES, fakeFetch(calls), (keyword, donePages) =>
			events.push({ keyword, donePages }),
		);

		expect(calls).toHaveLength(2);
		expect(events).toHaveLength(2);
		expect(events.every((event) => event.donePages === 1)).toBe(true);
		expect(new Set(events.map((event) => event.keyword))).toEqual(new Set(['A', 'B']));
	});

	it('跨关键词重复的条目会去重', async () => {
		let call = 0;
		const sameIds = async () => {
			call++;
			return {
				data: Array.from({ length: SIZE }, (_, index) => ({
					id: index + 1,
					name: `s-${index + 1}`,
					name_cn: '',
				})),
				total: SIZE,
			};
		};
		const candidates = await searchCandidates(['A', 'B'], 1, sameIds);
		expect(call).toBe(2);
		expect(candidates).toHaveLength(SIZE);
	});

	it('单个关键词失败不拖垮其它关键词，失败原因交给调用方', async () => {
		const failures: Array<{ keyword: string; message: string }> = [];
		const events: Array<{ keyword: string; rows: number; done: boolean }> = [];
		const fetchPage = async (keyword: string, offset = 0) => {
			if (keyword === 'B') {
				throw new ApiError(Status.BadGateway, 'Bangumi 搜索接口返回 HTTP 503', 'Bangumi 搜索接口返回 HTTP 503');
			}
			return {
				data: Array.from({ length: SIZE }, (_, index) => ({
					id: offset + index + 1,
					name: `${keyword}-${index + 1}`,
					name_cn: '',
				})),
				total: SIZE,
			};
		};

		const candidates = await searchCandidates(
			['A', 'B'],
			1,
			fetchPage,
			(keyword, _donePages, rows, done) => events.push({ keyword, rows, done }),
			(keyword, error) =>
				failures.push({ keyword, message: error instanceof Error ? error.message : String(error) }),
		);

		// A 的候选照常进入结果
		expect(candidates).toHaveLength(SIZE);
		expect(candidates.every((item) => item.name.startsWith('A-'))).toBe(true);
		expect(failures).toEqual([{ keyword: 'B', message: 'Bangumi 搜索接口返回 HTTP 503' }]);
		// 失败的关键词也要报「已查完、0 条」，否则前端的多关键词进度会停在中间
		expect(events.find((event) => event.keyword === 'B')).toEqual({ keyword: 'B', rows: 0, done: true });
	});

	it('转发原始请求记录，含成功与失败的关键词', async () => {
		const requests: BangumiSearchRequest[] = [];
		const fetchPage = async (keyword: string, offset = 0) => {
			if (keyword === 'B') {
				throw new ApiError(Status.BadGateway, 'Bangumi 搜索接口返回 HTTP 503', 'Bangumi 搜索接口返回 HTTP 503');
			}
			return {
				data: [{ id: offset + 1, name: 'A-1', name_cn: '' }],
				total: 1,
			};
		};
		await searchCandidates(['A', 'B'], 1, fetchPage, void 0, void 0, (request) => requests.push(request));
		expect(requests.map((item) => [item.keyword, item.ok]).sort()).toEqual([
			['A', true],
			['B', false],
		]);
	});
});

describe('normalizeBangumiSearchPages', () => {
	it('缺省与非法值回退默认页数', () => {
		expect(normalizeBangumiSearchPages(void 0)).toBe(DEFAULT_BANGUMI_SEARCH_PAGES);
		expect(normalizeBangumiSearchPages(Number.NaN)).toBe(DEFAULT_BANGUMI_SEARCH_PAGES);
		expect(normalizeBangumiSearchPages('3')).toBe(DEFAULT_BANGUMI_SEARCH_PAGES);
	});

	it('越界值夹到边界，小数向下取整', () => {
		expect(normalizeBangumiSearchPages(0)).toBe(1);
		expect(normalizeBangumiSearchPages(-2)).toBe(1);
		expect(normalizeBangumiSearchPages(99)).toBe(BANGUMI_SEARCH_PAGES_MAX);
		expect(normalizeBangumiSearchPages(2.8)).toBe(2);
	});
});

describe('bangumiMatchSchema', () => {
	it('允许不带体，也允许只带页数', () => {
		expect(bangumiMatchSchema.parse(null)).toBeNull();
		expect(bangumiMatchSchema.parse({})).toEqual({});
		expect(bangumiMatchSchema.parse({ searchPages: 3 })).toEqual({ searchPages: 3 });
		expect(bangumiMatchSchema.parse({ hint: ' 第二季是分割放送 ', searchPages: 2 })).toEqual({
			hint: '第二季是分割放送',
			searchPages: 2,
		});
	});

	it('页数越界或非整数时拒绝', () => {
		expect(bangumiMatchSchema.safeParse({ searchPages: 0 }).success).toBe(false);
		expect(bangumiMatchSchema.safeParse({ searchPages: 6 }).success).toBe(false);
		expect(bangumiMatchSchema.safeParse({ searchPages: 2.5 }).success).toBe(false);
	});

	it('成员关键词必须是字符串数组，空白项拒绝', () => {
		expect(bangumiMatchSchema.parse({ memberKeywords: ['无职转生 OVA'] })).toEqual({
			memberKeywords: ['无职转生 OVA'],
		});
		expect(bangumiMatchSchema.safeParse({ memberKeywords: '无职转生' }).success).toBe(false);
		expect(bangumiMatchSchema.safeParse({ memberKeywords: [1] }).success).toBe(false);
		expect(bangumiMatchSchema.safeParse({ memberKeywords: ['  '] }).success).toBe(false);
	});

	it('自定义关键词接受多个，空白、超长与超量拒绝', () => {
		expect(bangumiMatchSchema.parse({ customKeywords: ['正片', '剧场版'] })).toEqual({
			customKeywords: ['正片', '剧场版'],
		});
		expect(bangumiMatchSchema.safeParse({ customKeywords: ['  '] }).success).toBe(false);
		expect(
			bangumiMatchSchema.safeParse({ customKeywords: ['x'.repeat(BANGUMI_KEYWORD_MAX_LENGTH + 1)] }).success,
		).toBe(false);
		expect(
			bangumiMatchSchema.safeParse({
				customKeywords: Array.from(
					{ length: BANGUMI_CUSTOM_KEYWORDS_MAX + 1 },
					(_, index) => `关键词 ${index}`,
				),
			}).success,
		).toBe(false);
	});
});

/**
 * 默认只搜主系列，成员按需逐个加入。
 *
 * 合并成员的标题多数时候与主系列同名或只差后缀，多搜一份就是多付「每关键词 × 页数」
 * 的请求与候选 token；但成员也可能是另一部作品，所以不能做「全加/全不加」的开关，
 * 只能由用户挑具体哪几个。
 */
describe('resolveSearchKeywords', () => {
	const MEMBERS = ['无职转生 OVA', '无职转生 第二季'];

	it('默认只搜主系列标题，不带目录名', () => {
		expect(resolveSearchKeywords('无职转生 ～异世界行ったら本気だす～', '无职转生', MEMBERS)).toEqual([
			'无职转生 ～异世界行ったら本気だす～',
		]);
	});

	it('标题为空时退回目录名', () => {
		expect(resolveSearchKeywords('', '无职转生', MEMBERS)).toEqual(['无职转生']);
	});

	it('只加入被勾选的那几个成员标题', () => {
		expect(resolveSearchKeywords('无职转生', '无职转生', MEMBERS, ['无职转生 第二季'])).toEqual([
			'无职转生',
			'无职转生 第二季',
		]);
	});

	it('忽略不在成员列表里的标题，并去重、去空白', () => {
		expect(
			resolveSearchKeywords('无职转生', '无职转生', MEMBERS, ['无职转生 OVA', '无职转生 OVA', '不存在', '  ']),
		).toEqual(['无职转生', '无职转生 OVA']);
	});

	it('自定义关键词不受白名单限制，排在勾选标题之后并去重', () => {
		expect(resolveSearchKeywords('无职转生', '无职转生', MEMBERS, [], ['无职转生 剧场版', '无职转生'])).toEqual([
			'无职转生',
			'无职转生 剧场版',
		]);
	});
});

describe('normalizeCustomKeywords', () => {
	it('去空白、丢弃空串与超长项、按上限截断', () => {
		expect(normalizeCustomKeywords(['  剧场版  ', '', '   ', 'x'.repeat(BANGUMI_KEYWORD_MAX_LENGTH + 1)])).toEqual([
			'剧场版',
		]);
		const many = Array.from({ length: BANGUMI_CUSTOM_KEYWORDS_MAX + 3 }, (_, index) => `关键词 ${index}`);
		expect(normalizeCustomKeywords(many)).toHaveLength(BANGUMI_CUSTOM_KEYWORDS_MAX);
	});

	it('非数组与非法元素返回空数组', () => {
		expect(normalizeCustomKeywords(null)).toEqual([]);
		expect(normalizeCustomKeywords('剧场版')).toEqual([]);
		expect(normalizeCustomKeywords([1, '剧场版'])).toEqual(['剧场版']);
	});
});
