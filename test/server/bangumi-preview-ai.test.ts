import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalSeasonInput } from '~server/src/integrations/bangumi/sync';

/**
 * 预览对齐的编排：每一季都把「文件 → 官方剧集」交给模型分析，
 * 规则只在模型调用失败或没返回有效 map 时兜底；补充说明随请求发出，
 * 告警写到季级 `warnings`（预览界面渲染的就是这一层）。
 */

const chatJson = vi.fn();
const getSubject = vi.fn();
const getSubjectEpisodes = vi.fn();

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
	searchSubjects: vi.fn(),
}));
vi.mock('~server/src/integrations/bangumi/config', () => ({
	getBangumiConfig: async () => ({ concurrency: 2 }),
}));

const { runPreview } = await import('~server/src/integrations/bangumi/sync');

const detail = {
	id: 111,
	name: '某动画',
	name_cn: '某动画',
	type: 2,
	platform: 'TV',
	date: '2024-01-01',
	eps: 2,
	total_episodes: 2,
	meta_tags: [],
};

const episodes = [
	{ id: 1, subject_id: 111, type: 0, sort: 1, ep: 1, name: '', name_cn: '第1话', airdate: '2024-01-01' },
	{ id: 2, subject_id: 111, type: 0, sort: 2, ep: 2, name: '', name_cn: '第2话', airdate: '2024-01-08' },
];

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
	getSubject.mockResolvedValue(detail);
	getSubjectEpisodes.mockResolvedValue(episodes);
});

describe('runPreview 的模型对齐', () => {
	it('规则本来能对上时也交给模型分析，采用模型给出的集号', async () => {
		// 01/02 按文件名规则也能对上第 1/2 话，但模型判定 01 是第 2 话、02 是第 1 话
		chatJson.mockResolvedValue(alignReply({ f1: 'k2', f2: 'k1' }));

		const result = await runPreview([{ seasonId: 'season-1', subjectIds: [111] }], [local(['01.mp4', '02.mp4'])]);
		const season = result.seasons[0]!;

		expect(chatJson).toHaveBeenCalledTimes(1);
		expect(season.alignment).toBe('ai');
		expect(season.episodes.map((item) => [item.fileName, item.officialSort, item.title])).toEqual([
			['02.mp4', 1, '第1话'],
			['01.mp4', 2, '第2话'],
		]);
	});

	it('补充说明随对齐请求发出，并写入季级告警', async () => {
		chatJson.mockResolvedValue(alignReply({ f1: 'k1', f2: 'k2' }));

		const result = await runPreview(
			[{ seasonId: 'season-1', subjectIds: [111] }],
			[local(['01.mp4', '02.mp4'])],
			'这两部是 OVA，不要取集号',
		);
		const messages = chatJson.mock.calls[0]![0] as Array<{ role: string; content: string }>;

		expect(messages[0]!.content).toContain('用户补充说明：这两部是 OVA，不要取集号');
		expect(result.seasons[0]!.warnings).toContain('已按补充说明重新对齐');
	});

	it('补充说明经模型 numbers 指定集数时写入预览，非正片也可写第 0 集', async () => {
		getSubjectEpisodes.mockResolvedValue([
			...episodes,
			{ id: 3, subject_id: 111, type: 1, sort: 0, ep: 0, name: '', name_cn: '序章', airdate: '2024-01-01' },
		]);
		chatJson.mockResolvedValue({
			content: JSON.stringify({
				map: { f1: 'k3', f2: 'k1', f3: 'k2' },
				numbers: { f1: 0 },
				reason: '',
			}),
			usage: { total_tokens: 12 },
		});

		const result = await runPreview(
			[{ seasonId: 'season-1', subjectIds: [111] }],
			[local(['00.mp4', '01.mp4', '02.mp4'])],
			'第一季序章集数标为第0集',
		);
		const season = result.seasons[0]!;
		const prologue = season.episodes.find((item) => item.fileName === '00.mp4')!;

		expect(prologue.kind).toBe('special');
		expect(prologue.officialSort).toBe(0);
		// 有集数（这里显式指定 0）的排在最前，优先于正片
		expect(season.episodes.map((item) => item.fileName)).toEqual(['00.mp4', '01.mp4', '02.mp4']);
	});

	it('模型调用失败时退回规则对齐，并把失败原因写到季级告警', async () => {
		chatJson.mockRejectedValue(new Error('模型不可用'));

		const result = await runPreview([{ seasonId: 'season-1', subjectIds: [111] }], [local(['01.mp4', '02.mp4'])]);
		const season = result.seasons[0]!;

		expect(season.alignment).toBe('rule');
		expect(season.episodes.map((item) => [item.fileName, item.officialSort])).toEqual([
			['01.mp4', 1],
			['02.mp4', 2],
		]);
		expect(season.warnings.some((warning) => warning.includes('AI 对齐失败（模型不可用）'))).toBe(true);
	});
});
