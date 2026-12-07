import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bangumiDiscoverSearchSchema, bangumiDiscoverSubjectsSchema } from '~server/src/schema/bangumi-discover';

/**
 * 创建抽屉的数据来源。
 *
 * 上游全部注入假实现：这批用例只验证「翻几页、怎么去重、字段怎么映射、边界怎么拒绝」。
 */

const searchSubjectPage = vi.fn();
const getSubject = vi.fn();

vi.mock('~server/src/integrations/bangumi/client', () => ({ searchSubjectPage, getSubject }));
vi.mock('~server/src/integrations/bangumi/config', () => ({
	getBangumiConfig: async () => ({ concurrency: 2 }),
}));

const { readSubjectDetails, searchCandidates, toCandidateView, weekdayOfDate } =
	await import('~server/src/integrations/bangumi/discover');

beforeEach(() => {
	// 每个用例独立：调用次数是断言的一部分，不能带着上一个用例的记录
	searchSubjectPage.mockReset();
	getSubject.mockReset();
});

function subject(id: number, extra: Record<string, unknown> = {}) {
	return {
		id,
		name: `name-${id}`,
		name_cn: `中文-${id}`,
		date: '2026-10-01',
		eps: 12,
		images: { grid: `https://lain.bgm.tv/g/${id}.jpg`, large: `https://lain.bgm.tv/l/${id}.jpg` },
		tags: Array.from({ length: 12 }, (_, index) => ({ name: `tag-${index}`, count: 1 })),
		rating: { score: 7.5 },
		collection: { collect: 100 },
		...extra,
	};
}

describe('候选检索', () => {
	it('翻页并按 id 去重保序', async () => {
		searchSubjectPage
			.mockResolvedValueOnce({ data: [subject(1), subject(2)], total: 30 })
			.mockResolvedValueOnce({ data: [subject(2), subject(3)], total: 30 });
		const result = await searchCandidates({ keyword: '某动画', searchPages: 2 });
		expect(result.candidates.map((item) => item.id)).toEqual([1, 2, 3]);
		expect(searchSubjectPage).toHaveBeenCalledTimes(2);
	});

	it('按 total 判断末页，不白翻一页', async () => {
		searchSubjectPage.mockResolvedValue({ data: [subject(1)], total: 1 });
		const result = await searchCandidates({ keyword: 'x', searchPages: 5 });
		expect(searchSubjectPage).toHaveBeenCalledTimes(1);
		expect(result.hasMore).toBe(false);
	});

	it('上游不给 total 时，不足一页即末页', async () => {
		searchSubjectPage.mockResolvedValueOnce({ data: [subject(1)], total: 0 });
		const result = await searchCandidates({ keyword: 'x', searchPages: 3 });
		expect(searchSubjectPage).toHaveBeenCalledTimes(1);
		expect(result.hasMore).toBe(false);
	});

	it('满页且没到 total 时 hasMore，nextOffset 按实际条数推进', async () => {
		const page0 = Array.from({ length: 10 }, (_, index) => subject(index + 1));
		searchSubjectPage.mockResolvedValueOnce({ data: page0, total: 40 });
		const result = await searchCandidates({ keyword: 'x', searchPages: 1 });
		expect(result.hasMore).toBe(true);
		expect(result.nextOffset).toBe(10);
	});

	it('加载更多从 offset 接着翻，不回到第一页', async () => {
		searchSubjectPage.mockResolvedValue({ data: [subject(11)], total: 40 });
		const result = await searchCandidates({ keyword: 'x', searchPages: 1, offset: 10 });
		expect(searchSubjectPage).toHaveBeenCalledWith({ keyword: 'x' }, 10);
		expect(result.candidates.map((item) => item.id)).toEqual([11]);
	});

	it('去重后条数变少时，nextOffset 仍按实际读到的条数推进', async () => {
		// 两页各 10 条，其中 2 条重复：结果 18 条，但上游读到 20 条
		const page0 = Array.from({ length: 10 }, (_, index) => subject(index + 1));
		const page1 = Array.from({ length: 10 }, (_, index) => subject(index + 9));
		searchSubjectPage.mockResolvedValueOnce({ data: page0, total: 100 }).mockResolvedValueOnce({
			data: page1,
			total: 100,
		});
		const result = await searchCandidates({ keyword: 'x', searchPages: 2 });
		expect(result.candidates).toHaveLength(18);
		expect(result.nextOffset).toBe(20);
		expect(result.hasMore).toBe(true);
	});

	it('offset 超过上限时被夹到上限，不拼出天文数字请求', async () => {
		searchSubjectPage.mockResolvedValue({ data: [subject(1)], total: 0 });
		await searchCandidates({ keyword: 'x', searchPages: 1, offset: 999999 });
		expect(searchSubjectPage).toHaveBeenCalledWith({ keyword: 'x' }, 500);
	});

	it('关键词与季度都没有时拒绝，不会去搜全站', async () => {
		await expect(searchCandidates({})).rejects.toMatchObject({ body: expect.stringContaining('关键词或选择季度') });
		expect(searchSubjectPage).not.toHaveBeenCalled();
	});

	it('只有季度区间时按日期检索（当季新番）', async () => {
		searchSubjectPage.mockResolvedValue({ data: [subject(9)], total: 1 });
		await searchCandidates({ airDate: { from: '2026-10-01', to: '2027-01-01' }, sort: 'heat' });
		expect(searchSubjectPage).toHaveBeenCalledWith(
			{ airDate: { from: '2026-10-01', to: '2027-01-01' }, sort: 'heat' },
			0,
		);
	});

	it('按年份筛选就是给一整年区间：1 月 1 日到次年 1 月 1 日', async () => {
		searchSubjectPage.mockResolvedValue({ data: [subject(1)], total: 1 });
		await searchCandidates({ airDate: { from: '2024-01-01', to: '2025-01-01' }, sort: 'heat' });
		expect(searchSubjectPage).toHaveBeenCalledWith(
			{ airDate: { from: '2024-01-01', to: '2025-01-01' }, sort: 'heat' },
			0,
		);
	});
});

describe('候选字段映射', () => {
	it('封面取 grid，标签截前 8 个，评分与收藏取数值', () => {
		const view = toCandidateView(subject(7) as never);
		expect(view).toMatchObject({
			id: 7,
			nameCn: '中文-7',
			cover: 'https://lain.bgm.tv/g/7.jpg',
			rating: 7.5,
			collection: 100,
		});
		expect(view.tags).toHaveLength(8);
	});

	it('没有封面与评分时给空值而不是 undefined', () => {
		const view = toCandidateView({ id: 8, name: 'x', name_cn: '' } as never);
		expect(view.cover).toBe('');
		expect(view.rating).toBe(null);
		expect(view.collection).toBe(null);
		expect(view.tags).toEqual([]);
	});
});

describe('条目详情', () => {
	it('跳过不存在的条目，不让整批失败', async () => {
		getSubject.mockImplementation(async (id: number) => (id === 2 ? null : subject(id)));
		const result = await readSubjectDetails([1, 2, 3]);
		expect(result.map((item) => item.id)).toEqual([1, 3]);
	});

	it('一次最多 20 个条目', () => {
		const ids = Array.from({ length: 21 }, (_, index) => index + 1);
		return expect(readSubjectDetails(ids)).rejects.toMatchObject({ body: expect.stringContaining('最多查询 20') });
	});
});

describe('参数模式', () => {
	it('关键词与季度至少一个', () => {
		expect(bangumiDiscoverSearchSchema.safeParse({}).success).toBe(false);
		expect(bangumiDiscoverSearchSchema.safeParse({ keyword: '  ' }).success).toBe(false);
		expect(bangumiDiscoverSearchSchema.safeParse({ keyword: 'x' }).success).toBe(true);
		expect(
			bangumiDiscoverSearchSchema.safeParse({ airDate: { from: '2026-10-01', to: '2027-01-01' } }).success,
		).toBe(true);
	});

	it('日期必须是 YYYY-MM-DD', () => {
		const bad = bangumiDiscoverSearchSchema.safeParse({ airDate: { from: '2026/10/01', to: '2027-01-01' } });
		expect(bad.success).toBe(false);
	});

	it('只选季度时允许空关键词（抽屉里清空搜索框是正常操作）', () => {
		const result = bangumiDiscoverSearchSchema.safeParse({
			keyword: '',
			airDate: { from: '2026-10-01', to: '2027-01-01' },
		});
		expect(result.success).toBe(true);
	});

	it('季度区间反序直接拒绝：上游只会回空列表，看起来像「这个季度没有新番」', () => {
		const reversed = bangumiDiscoverSearchSchema.safeParse({
			airDate: { from: '2027-01-01', to: '2026-10-01' },
		});
		expect(reversed.success).toBe(false);
	});

	it('页数上限与条目上限来自共享边界', () => {
		expect(bangumiDiscoverSearchSchema.safeParse({ keyword: 'x', searchPages: 6 }).success).toBe(false);
		expect(bangumiDiscoverSearchSchema.safeParse({ keyword: 'x', searchPages: 5 }).success).toBe(true);
		expect(bangumiDiscoverSubjectsSchema.safeParse({ subjectIds: [] }).success).toBe(false);
		expect(
			bangumiDiscoverSubjectsSchema.safeParse({ subjectIds: Array.from({ length: 21 }, (_, i) => i + 1) })
				.success,
		).toBe(false);
	});
});

describe('放送星期', () => {
	it('按首播日期推算：周日归 7，其余 1-6', () => {
		expect(weekdayOfDate('2026-10-05')).toBe(1); // 周一
		expect(weekdayOfDate('2026-10-11')).toBe(7); // 周日
	});

	it('未定档或格式不合法时缺失，不猜成周一', () => {
		expect(weekdayOfDate(undefined)).toBeUndefined();
		expect(weekdayOfDate('')).toBeUndefined();
		expect(weekdayOfDate('2026-13-01')).toBeUndefined();
		expect(weekdayOfDate('2026-1-5')).toBeUndefined();
	});

	it('候选带着星期，未定档的候选没有该字段', () => {
		expect(toCandidateView({ id: 11, name: 'x', name_cn: '' } as never).airWeekday).toBeUndefined();
		const dated = toCandidateView({ id: 12, name: 'x', name_cn: '', date: '2026-10-05' } as never);
		expect(dated.airWeekday).toBe(1);
	});
});
