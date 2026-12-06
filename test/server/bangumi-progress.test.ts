import { beforeEach, describe, expect, it } from 'vitest';
import { EVENT_NAMES } from '~shared/events';
import { eventBus } from '~server/src/event/bus';
import {
	advanceSearchProgress,
	beginSearchProgress,
	clearSearchProgress,
	readSearchProgress,
	recordSearchProgress,
	switchSearchProgressToModel,
} from '~server/src/integrations/bangumi/progress';

const SERIES = 'series-under-test';

describe('检索进度状态表', () => {
	beforeEach(() => {
		clearSearchProgress(SERIES);
		eventBus.reset();
	});

	it('begin 登记页数与全部关键词，初始未完成', () => {
		beginSearchProgress(SERIES, 3, ['进击的巨人', '巨人 最终季']);
		const snapshot = readSearchProgress(SERIES)!;
		expect(snapshot.pages).toBe(3);
		expect(snapshot.phase).toBe('search');
		expect(snapshot.rows).toBe(0);
		expect(snapshot.keywords.map((item) => item.keyword)).toEqual(['进击的巨人', '巨人 最终季']);
		expect(snapshot.keywords.every((item) => item.donePages === 0 && !item.done)).toBe(true);
	});

	it('翻页事件按关键词累加，rows 是各关键词之和', () => {
		beginSearchProgress(SERIES, 2, ['A', 'B']);
		advanceSearchProgress(SERIES, 'A', 1, 10, false);
		advanceSearchProgress(SERIES, 'B', 2, 20, true);

		const snapshot = readSearchProgress(SERIES)!;
		const a = snapshot.keywords.find((item) => item.keyword === 'A')!;
		const b = snapshot.keywords.find((item) => item.keyword === 'B')!;
		expect(a).toMatchObject({ donePages: 1, rows: 10, done: false });
		expect(b).toMatchObject({ donePages: 2, rows: 20, done: true });
		expect(snapshot.rows).toBe(30);
	});

	it('未知关键词或未知系列的翻页事件直接忽略', () => {
		beginSearchProgress(SERIES, 1, ['A']);
		advanceSearchProgress(SERIES, '不存在', 1, 5, true);
		advanceSearchProgress('别的系列', 'A', 1, 5, true);

		expect(readSearchProgress(SERIES)!.rows).toBe(0);
		expect(readSearchProgress('别的系列')).toBeNull();
	});

	it('model 事件把阶段切成挑选', () => {
		beginSearchProgress(SERIES, 1, ['A']);
		advanceSearchProgress(SERIES, 'A', 1, 8, true);
		switchSearchProgressToModel(SERIES);
		expect(readSearchProgress(SERIES)!.phase).toBe('model');
		// 已取回的条数不因切阶段丢失
		expect(readSearchProgress(SERIES)!.rows).toBe(8);
	});

	it('读取结果是副本，改它不会污染状态表', () => {
		beginSearchProgress(SERIES, 1, ['A']);
		const first = readSearchProgress(SERIES)!;
		first.rows = 999;
		first.keywords[0]!.donePages = 9;

		const second = readSearchProgress(SERIES)!;
		expect(second.rows).toBe(0);
		expect(second.keywords[0]!.donePages).toBe(0);
	});

	it('重复 begin 覆盖上一轮，不残留旧关键词', () => {
		beginSearchProgress(SERIES, 5, ['旧关键词']);
		beginSearchProgress(SERIES, 1, ['新关键词']);
		const snapshot = readSearchProgress(SERIES)!;
		expect(snapshot.pages).toBe(1);
		expect(snapshot.keywords.map((item) => item.keyword)).toEqual(['新关键词']);
	});

	it('clear 之后读不到任何状态', () => {
		beginSearchProgress(SERIES, 1, ['A']);
		clearSearchProgress(SERIES);
		expect(readSearchProgress(SERIES)).toBeNull();
	});

	it('recordSearchProgress 按事件类型分发', () => {
		recordSearchProgress(SERIES, { type: 'begin', pages: 2, keywords: ['A'] });
		recordSearchProgress(SERIES, { type: 'page', keyword: 'A', donePages: 1, rows: 10, done: false });
		expect(readSearchProgress(SERIES)).toMatchObject({ pages: 2, rows: 10, phase: 'search' });

		recordSearchProgress(SERIES, { type: 'model' });
		expect(readSearchProgress(SERIES)!.phase).toBe('model');
	});
});

describe('检索进度广播', () => {
	beforeEach(() => {
		clearSearchProgress(SERIES);
		eventBus.reset();
	});

	it('每次状态变化都推一份完整快照，带 seriesId', () => {
		const events: Array<{ seriesId: string; progress: { rows: number } | null }> = [];
		eventBus.on(EVENT_NAMES.bangumiMatchProgress, (payload) => {
			events.push(payload as { seriesId: string; progress: { rows: number } | null });
		});

		recordSearchProgress(SERIES, { type: 'begin', pages: 2, keywords: ['A'] });
		recordSearchProgress(SERIES, { type: 'page', keyword: 'A', donePages: 1, rows: 10, done: false });

		expect(events.map((item) => item.seriesId)).toEqual([SERIES, SERIES]);
		expect(events[0]!.progress).toMatchObject({ pages: 2, rows: 0, phase: 'search' });
		expect(events[1]!.progress).toMatchObject({ rows: 10 });
	});

	it('结束后推一条 progress=null，让前端收起进度', () => {
		const events: Array<{ seriesId: string; progress: unknown }> = [];
		eventBus.on(EVENT_NAMES.bangumiMatchProgress, (payload) => {
			events.push(payload as { seriesId: string; progress: unknown });
		});

		recordSearchProgress(SERIES, { type: 'begin', pages: 1, keywords: ['A'] });
		clearSearchProgress(SERIES);

		expect(events.at(-1)).toEqual({ seriesId: SERIES, progress: null });
	});
});
