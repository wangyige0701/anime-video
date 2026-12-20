import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
	BangumiSearchCachePage,
	BangumiSubjectCacheEntry,
	LocalSeasonInput,
} from '~server/src/integrations/bangumi/sync';
import {
	bangumiMatchSchema,
	bangumiPreviewSchema,
	seasonBangumiMatchSchema,
	seasonBangumiPreviewSchema,
} from '~server/src/schema/bangumi-sync';

/**
 * 前端回传缓存复用：
 * - 重新匹配只带说明时，前端回传的成功搜索页不再请求 Bangumi；
 * - 重新对齐只带说明时，前端回传的条目详情与全部剧集不再请求 Bangumi；
 * - 缺失部分（新页 / 新条目）仍按正常流程请求，非法缓存项忽略并重新请求。
 */

const chatJson = vi.fn();
const getSubject = vi.fn();
const getSubjectEpisodes = vi.fn();
const searchSubjects = vi.fn();

vi.mock('~server/src/integrations/ai/client', async (importOriginal) => {
	const actual = await importOriginal<typeof import('~server/src/integrations/ai/client')>();
	return { ...actual, chatJson };
});
vi.mock('~server/src/integrations/ai/config', () => ({
	getAiConfig: async () => ({ concurrency: 2 }),
}));
vi.mock('~server/src/integrations/bangumi/client', () => ({
	getSubject,
	getSubjectEpisodes,
	searchSubjects,
}));
vi.mock('~server/src/integrations/bangumi/config', () => ({
	getBangumiConfig: async () => ({ concurrency: 2 }),
}));

const { normalizeSearchCache, normalizeSubjectCache, runMatch, runPreview } =
	await import('~server/src/integrations/bangumi/sync');

const detail = {
	id: 111,
	name: '某动画',
	name_cn: '某动画 中文',
	type: 2,
	platform: 'TV',
	date: '2024-01-01',
	eps: 2,
	total_episodes: 2,
	meta_tags: [],
};

const episodes = [
	{
		id: 1,
		subject_id: 111,
		type: 0,
		sort: 1,
		ep: 1,
		name: '',
		name_cn: '第1话',
		airdate: '2024-01-01',
		duration: '',
	},
	{
		id: 2,
		subject_id: 111,
		type: 0,
		sort: 2,
		ep: 2,
		name: '',
		name_cn: '第2话',
		airdate: '2024-01-08',
		duration: '',
	},
];

const otherDetail = { ...detail, id: 222, name: '某动画 第二季', name_cn: '某动画 第二季', date: '2025-01-01' };
const otherEpisodes = [
	{
		id: 11,
		subject_id: 222,
		type: 0,
		sort: 1,
		ep: 1,
		name: '',
		name_cn: '第二季 第1话',
		airdate: '2025-01-01',
		duration: '',
	},
];

function searchRow(id: number, name = `条目${id}`) {
	return { id, name, name_cn: `${name} 中文` };
}

function searchPage(keyword: string, offset: number, ids: number[], total: number): BangumiSearchCachePage {
	return {
		keyword,
		offset,
		total,
		data: ids.map((id) => searchRow(id)),
	};
}

function local(files: string[]): LocalSeasonInput {
	return {
		seasonId: 'season-1',
		seriesId: 'series-1',
		seriesTitle: '系列',
		seriesPath: '系列目录',
		seriesMainSeasonId: 'season-1',
		path: '系列目录/第1季',
		title: '第1季',
		episodes: files.map((fileName, index) => ({ id: `e${index + 1}`, fileName })),
	};
}

function matchReply() {
	return {
		content: JSON.stringify({
			seasons: [{ alias: 's1', order: 1, subjectIds: [1] }],
			notes: '',
		}),
		usage: { total_tokens: 12 },
	};
}

function alignReply(map: Record<string, string | null>) {
	return {
		content: JSON.stringify({ map, reason: '' }),
		usage: { total_tokens: 12 },
	};
}

beforeEach(() => {
	chatJson.mockReset();
	getSubject.mockReset();
	getSubjectEpisodes.mockReset();
	searchSubjects.mockReset();
	chatJson.mockResolvedValue(matchReply());
});

describe('搜索页缓存复用', () => {
	it('命中前端缓存页时不再请求 Bangumi，记录标记 cached 并照常返回候选', async () => {
		const result = await runMatch('某动画', '某动画', [local(['01.mp4', '02.mp4'])], [], {
			searchCache: [searchPage('某动画', 0, [1, 2], 2)],
		});

		expect(searchSubjects).not.toHaveBeenCalled();
		expect(chatJson).toHaveBeenCalledTimes(1);
		expect(result.candidates.map((item) => item.id)).toEqual([1, 2]);
		expect(result.searchRequests).toHaveLength(1);
		expect(result.searchRequests[0]).toMatchObject({
			keyword: '某动画',
			page: 1,
			offset: 0,
			ok: true,
			total: 2,
			cached: true,
		});
		expect(result.searchRequests[0]!.data.map((row) => row.id)).toEqual([1, 2]);
	});

	it('只缓存了第一页时，缺少的后续页才请求 Bangumi', async () => {
		searchSubjects.mockImplementation(async (_keyword: string, offset: number) => ({
			data: Array.from({ length: 10 }, (_, index) => searchRow(offset + index + 11)),
			total: 25,
		}));

		const result = await runMatch('某动画', '某动画', [local(['01.mp4'])], [], {
			pages: 2,
			searchCache: [
				searchPage(
					'某动画',
					0,
					Array.from({ length: 10 }, (_, index) => index + 1),
					25,
				),
			],
		});

		expect(searchSubjects).toHaveBeenCalledTimes(1);
		expect(searchSubjects).toHaveBeenCalledWith('某动画', 10);
		expect(result.candidates).toHaveLength(20);
		expect(result.searchRequests.map((item) => [item.page, item.offset, Boolean(item.cached)])).toEqual([
			[1, 0, true],
			[2, 10, false],
		]);
	});

	it('缓存关键词与本次不同不会命中，仍请求 Bangumi', async () => {
		searchSubjects.mockResolvedValue({ data: [searchRow(1)], total: 1 });
		const result = await runMatch('某动画', '某动画', [local(['01.mp4'])], [], {
			searchCache: [searchPage('别的关键词', 0, [9], 1)],
		});

		expect(searchSubjects).toHaveBeenCalledTimes(1);
		expect(result.searchRequests[0]!.cached).toBeUndefined();
	});

	it('丢弃非法搜索页缓存项，不影响本次匹配', () => {
		const map = normalizeSearchCache([
			searchPage('某动画', 0, [1], 1),
			{ keyword: '', offset: 0, total: 1, data: [] },
			{ keyword: '某动画', offset: -1, total: 1, data: [] },
			{ keyword: '某动画', offset: 10, total: 1, data: [{ id: 'bad', name: 'x' }] },
		]);
		expect([...map.keys()]).toEqual(['某动画|0']);
		expect(map.get('某动画|0')!.data[0]).toMatchObject({ id: 1, name_cn: '条目1 中文' });
	});
});

describe('条目缓存复用', () => {
	it('全部条目命中前端缓存时不再请求 Bangumi，仍按说明重走模型分析', async () => {
		chatJson.mockResolvedValue(alignReply({ f1: 'k1', f2: 'k2' }));

		const result = await runPreview(
			[{ seasonId: 'season-1', subjectIds: [111] }],
			[local(['01.mp4', '02.mp4'])],
			'这两部顺序反过来',
			[{ subjectId: 111, detail, episodes }],
		);

		expect(getSubject).not.toHaveBeenCalled();
		expect(getSubjectEpisodes).not.toHaveBeenCalled();
		expect(chatJson).toHaveBeenCalledTimes(1);
		const messages = chatJson.mock.calls[0]![0] as Array<{ role: string; content: string }>;
		expect(messages[0]!.content).toContain('用户补充说明：这两部顺序反过来');
		expect(result.subjectRequests).toEqual([{ subjectId: 111, ok: true, detail, episodes, cached: true }]);
		expect(result.seasons[0]!.alignment).toBe('ai');
		expect(result.subjects[0]!.episodes).toHaveLength(2);
	});

	it('回到第一步新增的条目未被缓存，只请求新增的那一个', async () => {
		chatJson.mockResolvedValue(alignReply({ f1: 'k1', f2: 'k2' }));
		getSubject.mockResolvedValue(otherDetail);
		getSubjectEpisodes.mockResolvedValue(otherEpisodes);

		const result = await runPreview(
			[{ seasonId: 'season-1', subjectIds: [111, 222] }],
			[local(['01.mp4', '02.mp4'])],
			'新增了第二季条目',
			[{ subjectId: 111, detail, episodes }],
		);

		expect(getSubject).toHaveBeenCalledTimes(1);
		expect(getSubject).toHaveBeenCalledWith(222);
		expect(getSubjectEpisodes).toHaveBeenCalledTimes(1);
		expect(getSubjectEpisodes).toHaveBeenCalledWith(222);
		expect(result.subjectRequests.map((item) => [item.subjectId, Boolean(item.cached)])).toEqual([
			[111, true],
			[222, false],
		]);
	});

	it('非法条目缓存（非动画或详情不对应）被忽略并重新请求', async () => {
		chatJson.mockResolvedValue(alignReply({ f1: 'k1', f2: 'k2' }));
		getSubject.mockResolvedValue(detail);
		getSubjectEpisodes.mockResolvedValue(episodes);

		const result = await runPreview(
			[{ seasonId: 'season-1', subjectIds: [111] }],
			[local(['01.mp4', '02.mp4'])],
			void 0,
			[
				{ subjectId: 111, detail: { ...detail, type: 1 }, episodes } satisfies BangumiSubjectCacheEntry,
				{ subjectId: 111, detail: { ...detail, id: 999 }, episodes } satisfies BangumiSubjectCacheEntry,
			],
		);

		expect(getSubject).toHaveBeenCalledWith(111);
		expect(getSubjectEpisodes).toHaveBeenCalledWith(111);
		expect(result.subjectRequests[0]!.cached).toBeUndefined();
	});

	it('归一化只保留字段齐全的条目', () => {
		const map = normalizeSubjectCache([
			{ subjectId: 111, detail, episodes },
			{ subjectId: 111, detail: { ...detail, type: 1 }, episodes },
			{ subjectId: 222, detail: otherDetail, episodes: [{ id: 'bad' }] },
		]);
		expect([...map.keys()]).toEqual([111]);
		expect(map.get(111)!.episodes).toHaveLength(2);
	});
});

describe('缓存字段 schema', () => {
	it('match 系列级与季级都接收并保留 searchCache', () => {
		const searchCache = [
			{
				keyword: '某动画',
				offset: 0,
				total: 1,
				data: [{ id: 1, name: '某动画', custom: 'keep' }],
			},
		];
		const series = bangumiMatchSchema.parse({ searchCache }) as {
			searchCache: Array<{ data: Array<{ custom?: string }> }>;
		};
		const season = seasonBangumiMatchSchema.parse({ searchCache }) as typeof series;
		expect(series.searchCache[0]!.data[0]!.custom).toBe('keep');
		expect(season.searchCache[0]!.data[0]!.custom).toBe('keep');
	});

	it('preview 系列级与季级都接收并保留 subjectCache 的原始详情字段', () => {
		const subjectCache = [
			{
				subjectId: 111,
				detail: { ...detail, extra: 'keep' },
				episodes: [{ ...episodes[0]!, duration: '24m' }],
			},
		];
		const series = bangumiPreviewSchema.parse({
			seasons: [{ seasonId: 'season-1', subjectIds: [111] }],
			subjectCache,
		}) as { subjectCache: Array<{ detail: { extra?: string }; episodes: Array<{ duration?: string }> }> };
		const season = seasonBangumiPreviewSchema.parse({
			subjectIds: [111],
			subjectCache,
		}) as typeof series;
		expect(series.subjectCache[0]!.detail.extra).toBe('keep');
		expect(series.subjectCache[0]!.episodes[0]!.duration).toBe('24m');
		expect(season.subjectCache[0]!.detail.extra).toBe('keep');
	});
});
