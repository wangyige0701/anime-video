import { describe, expect, it } from 'vitest';
import type { IndexEntry } from '@/utils/entries';
import { entryTarget } from '@/utils/entries';
import { WebRoute } from '~shared/web-route-config';

/** 卡片跳转目标：季条目进季详情页，系列条目进系列详情页 */
function entry(overrides: Partial<IndexEntry>): IndexEntry {
	return {
		id: 'x',
		key: 'x',
		kind: 'series',
		seriesId: 'series-1',
		mainSeriesId: 'series-1',
		cover: '',
		title: '标题',
		description: '',
		dates: [],
		types: [],
		status: 0,
		series: { id: 'series-1', name: '系列目录' } as IndexEntry['series'],
		...overrides,
	} as IndexEntry;
}

describe('entryTarget', () => {
	it('季条目指向季详情页，用季 id 而不是系列 id', () => {
		const target = entryTarget(entry({ kind: 'season', key: 'season-9', seasonId: 'season-9' }));
		// 与系列详情页同构：末段带季标题，地址栏里能认出是哪一季
		expect(target).toEqual({
			name: WebRoute.SEASON,
			params: { seasonId: 'season-9', name: '标题' },
		});
	});

	it('系列条目指向系列详情页，并带上目录名', () => {
		const target = entryTarget(entry({}));
		expect(target).toEqual({
			name: WebRoute.DETAIL,
			params: { seriesId: 'series-1', name: '系列目录' },
		});
	});

	it('季条目缺少季 id 时退化为系列详情页，不会跳到 /season/undefined', () => {
		const target = entryTarget(entry({ kind: 'season', key: 'season-9' }));
		expect(target).toEqual({
			name: WebRoute.DETAIL,
			params: { seriesId: 'series-1', name: '系列目录' },
		});
	});
});
