import { describe, expect, it } from 'vitest';
import {
	BANGUMI_SEARCH_PAGE_SIZE,
	DEFAULT_BANGUMI_SEARCH_PAGES,
	normalizeBangumiSearchPages,
	BANGUMI_SEARCH_PAGES_MAX,
} from '~shared/bangumi-search';
import { collectSubjectPages } from '~server/src/integrations/bangumi/sync';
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
});

describe('normalizeBangumiSearchPages', () => {
	it('缺省与非法值回退默认页数', () => {
		expect(normalizeBangumiSearchPages(undefined)).toBe(DEFAULT_BANGUMI_SEARCH_PAGES);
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
});
