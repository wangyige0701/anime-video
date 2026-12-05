import { describe, expect, it } from 'vitest';
import {
	DEFAULT_BANGUMI_SEARCH_PAGES,
	normalizeBangumiSearchPages,
	BANGUMI_SEARCH_PAGES_MAX,
} from '~shared/bangumi-search';
import { collectSubjectPages } from '~server/src/integrations/bangumi/sync';
import { bangumiMatchSchema } from '~server/src/schema/bangumi-sync';

/** 假上游：按 offset 切片返回，记录每次请求的 offset，便于断言翻没翻页 */
function fakeSearch(total: number) {
	const offsets: number[] = [];
	const fetchPage = async (_keyword: string, offset = 0) => {
		offsets.push(offset);
		const size = 20;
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
		expect(rows).toHaveLength(20);
		expect(offsets).toEqual([0]);
	});

	it('按 offset 串行翻页', async () => {
		const { fetchPage, offsets } = fakeSearch(45);
		const rows = await collectSubjectPages('关键词', 2, fetchPage);
		expect(rows).toHaveLength(40);
		expect(offsets).toEqual([0, 20]);
		expect(rows[0]!.id).toBe(1);
		expect(rows[39]!.id).toBe(40);
	});

	it('命中总数已取完时不再多请求一页', async () => {
		const { fetchPage, offsets } = fakeSearch(20);
		const rows = await collectSubjectPages('关键词', 3, fetchPage);
		expect(rows).toHaveLength(20);
		expect(offsets).toEqual([0]);
	});

	it('末页不满一页时按命中总数停下，不再多翻一次空页', async () => {
		const { fetchPage, offsets } = fakeSearch(30);
		const rows = await collectSubjectPages('关键词', 3, fetchPage);
		expect(rows).toHaveLength(30);
		expect(offsets).toEqual([0, 20]);
	});

	it('上游不报总数时靠空页停下', async () => {
		const offsets: number[] = [];
		const fetchPage = async (_keyword: string, offset = 0) => {
			offsets.push(offset);
			const data =
				offset === 0
					? Array.from({ length: 20 }, (_, index) => ({
							id: index + 1,
							name: `subject-${index + 1}`,
							name_cn: '',
						}))
					: [];
			return { data, total: 0 };
		};
		const rows = await collectSubjectPages('关键词', 3, fetchPage);
		expect(rows).toHaveLength(20);
		expect(offsets).toEqual([0, 20]);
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
