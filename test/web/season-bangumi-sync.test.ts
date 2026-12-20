import { describe, expect, it } from 'vitest';
import type { BangumiSeasonPreviewResult } from '@/@types/bangumi-sync';
import {
	buildSeasonSnapshot,
	flattenSeasonApply,
	seasonOfPreview,
	subjectIdsOfMatch,
	toSeriesPreviewResult,
} from '@/utils/seasonBangumiSync';
import { createSelection, buildApplyInput, diffPreview } from '@/utils/bangumiSync';

/**
 * 季级同步的形状适配。
 *
 * 服务端季级接口只返回一个季，而勾选/差异比较是按「系列 + 若干季」写的。
 * 适配层要保证两件事：季级永远不产生系列字段的勾选，以及提交时能拆成平铺的一项。
 */

const seasonPreview = {
	seasonId: 'season-2',
	seriesId: 'series-1',
	seriesTitle: '某动画',
	seriesPath: 'E:////库////某动画',
	seriesMainSeasonId: '',
	subjectIds: [],
	path: '第 2 季',
	fromTitle: '第 2 季',
	title: '第二季',
	alignment: 'rule' as const,
	episodes: [
		{
			episodeId: 'e1',
			fileName: 'e1.mp4',
			position: 1,
			officialSort: 1,
			kind: 'main' as const,
			title: '第一集',
			officialTitle: '第一集',
			coveredCount: 0,
			coveredTitles: [],
			episodeNumberEnd: null,
		},
	],
	missing: [],
	notes: [],
	warnings: [],
	profile: {
		title: '第二季',
		description: '简介',
		date: [2025, 10] as [number, number],
		status: 3,
		types: [1],
		typesMatched: [],
		typesUnmatched: [],
	},
};

const serverPreview: BangumiSeasonPreviewResult = {
	seasonId: 'season-2',
	seriesId: 'series-1',
	season: seasonPreview,
	subjects: [],
	subjectRequests: [{ subjectId: 1, ok: true, detail: { id: 1, name: '某动画' }, episodes: [] }],
	warnings: ['顶层告警'],
};

describe('toSeriesPreviewResult', () => {
	it('只包一季并保留告警', () => {
		const result = toSeriesPreviewResult(serverPreview);
		expect(result.seriesId).toBe('series-1');
		expect(result.seasons).toHaveLength(1);
		expect(result.seasons[0]).toBe(seasonPreview);
		expect(result.subjectRequests).toBe(serverPreview.subjectRequests);
		expect(result.warnings).toEqual(['顶层告警']);
	});

	it('季级提交不含系列段，勾选只落在这一季', () => {
		const snapshot = buildSeasonSnapshot({
			id: 'season-2',
			title: '第 2 季',
			description: '',
			date: [],
			status: 0,
			types: [],
			asEntry: false,
			subjectIds: [],
			episodes: [{ id: 'e1', title: '旧标题', kind: 'main' }],
		});
		const preview = toSeriesPreviewResult(serverPreview);
		const selection = createSelection(preview, diffPreview(preview, snapshot));

		// 季级提交里也不该出现 series 段（主节点图集不归季级同步管）
		const input = buildApplyInput(preview, selection);
		expect(input.series).toBeUndefined();
		expect(input.seasons).toHaveLength(1);
	});
});

describe('buildSeasonSnapshot', () => {
	it('季段是这一季的当前值', () => {
		const snapshot = buildSeasonSnapshot({
			id: 'season-2',
			title: '第 2 季',
			description: '本季简介',
			date: [2025, 10],
			status: 3,
			types: [1],
			asEntry: true,
			subjectIds: [12345],
			episodes: [
				{ id: 'e1', title: '第一集', kind: 'main' },
				{ id: 'e2', title: 'SP', kind: 'special' },
			],
		});

		expect(snapshot.series).toEqual({ images: [] });
		expect(snapshot.seasons).toHaveLength(1);
		expect(snapshot.seasons[0]).toMatchObject({
			seasonId: 'season-2',
			title: '第 2 季',
			description: '本季简介',
			asEntry: true,
			subjectIds: [12345],
			episodeIds: ['e1', 'e2'],
		});
		expect(snapshot.seasons[0]!.episodeKinds).toEqual({ e1: 'main', e2: 'special' });
	});
});

describe('flattenSeasonApply', () => {
	it('取出这一季的写入项', () => {
		const item = flattenSeasonApply({
			seasons: [{ seasonId: 'season-2', title: '第二季', asEntry: true }],
		});
		expect(item).toEqual({ seasonId: 'season-2', title: '第二季', asEntry: true });
	});

	it('只有 seasonId 或完全没有季时返回 null（不发起空写入）', () => {
		expect(flattenSeasonApply({ seasons: [{ seasonId: 'season-2' }] })).toBeNull();
		expect(flattenSeasonApply({})).toBeNull();
		expect(flattenSeasonApply({ seasons: [] })).toBeNull();
	});
});

describe('匹配与预览的取值', () => {
	const match = {
		seriesId: 'series-1',
		seriesName: '某动画',
		seasons: [
			{
				seasonId: 'season-2',
				title: '',
				path: '第 2 季',
				fileCount: 1,
				specialCount: 0,
				sampleFiles: [],
				subjectIds: [12345],
			},
		],
		candidates: [],
		searchRequests: [],
		notes: '',
		warnings: [],
	};

	it('按季 id 取建议条目', () => {
		expect(subjectIdsOfMatch(match, 'season-2')).toEqual([12345]);
		expect(subjectIdsOfMatch(match, 'season-x')).toEqual([]);
		expect(subjectIdsOfMatch(null, 'season-2')).toEqual([]);
	});

	it('预览里取第一季；没有季时返回 null', () => {
		expect(seasonOfPreview(toSeriesPreviewResult(serverPreview))?.seasonId).toBe('season-2');
		const empty = toSeriesPreviewResult({ ...serverPreview, season: void 0 as never });
		expect(seasonOfPreview({ ...empty, seasons: [] })).toBeNull();
	});
});
