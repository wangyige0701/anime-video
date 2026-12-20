import { describe, expect, it } from 'vitest';
import type { SeasonIndexItem, SeriesIndexItem } from '../../types/videos';
import { buildEntries, buildEntryPage, normalizeDisplayMode } from '../../web/src/utils/entries';

/** 季摘要夹具：默认全部字段为空，由用例按需覆盖 */
function season(id: string, overrides: Partial<SeasonIndexItem> = {}): SeasonIndexItem {
	return {
		id,
		seriesId: 's1',
		seriesTitle: '某动画',
		sort: 1,
		title: id,
		description: '',
		date: [],
		types: [],
		status: 0,
		cover: '',
		imageCount: 0,
		subjectIds: [],
		asEntry: false,
		hostSeasonId: '',
		...overrides,
	};
}

/** 系列摘要夹具 */
function series(id: string, overrides: Partial<SeriesIndexItem> = {}): SeriesIndexItem {
	return {
		id,
		path: `/${id}`,
		name: id,
		title: id,
		images: [],
		description: '',
		date: [],
		types: [],
		mainSeasonId: '',
		mergedIds: [],
		mergedSeasonOrder: [],
		mergedImageOrder: [],
		status: 0,
		seasonEntries: [],
		...overrides,
	};
}

describe('normalizeDisplayMode', () => {
	it('只接受白名单，脏值回落按系列', () => {
		expect(normalizeDisplayMode('season')).toBe('season');
		expect(normalizeDisplayMode('series')).toBe('series');
		expect(normalizeDisplayMode('grid')).toBe('series');
		expect(normalizeDisplayMode(null)).toBe('series');
		expect(normalizeDisplayMode(void 0)).toBe('series');
	});
});

describe('buildEntries：按系列', () => {
	it('每个主系列一条，成员系列不出', () => {
		const list = [series('main', { mergedIds: ['member'] }), series('member'), series('other')];
		const entries = buildEntries(list, 'series');
		expect(entries.map((entry) => entry.key)).toEqual(['main', 'other']);
		expect(entries.every((entry) => entry.kind === 'series')).toBe(true);
	});

	it('单季且季独立时仍然生成系列条目（否则按系列视图整部消失）', () => {
		const list = [
			series('only', {
				seasonEntries: [season('s1', { asEntry: true, subjectIds: [1] })],
			}),
		];
		const entries = buildEntries(list, 'series');
		expect(entries).toHaveLength(1);
		expect(entries[0]!.kind).toBe('series');
	});
});

describe('buildEntries：按季', () => {
	it('全部季独立时不出系列条目，只出季条目', () => {
		const list = [
			series('only', {
				title: '某动画',
				seasonEntries: [
					season('s1', { asEntry: true, subjectIds: [1] }),
					season('s2', { asEntry: true, subjectIds: [2] }),
				],
			}),
		];
		const entries = buildEntries(list, 'season');
		expect(entries.map((entry) => entry.key)).toEqual(['s1', 's2']);
		expect(entries.every((entry) => entry.kind === 'season')).toBe(true);
	});

	it('存在非独立季时保留系列条目，让它们随系列展示', () => {
		const list = [
			series('main', {
				title: '某动画',
				seasonEntries: [season('s1', { asEntry: true, subjectIds: [1] }), season('s2')],
			}),
		];
		const entries = buildEntries(list, 'season');
		expect(entries.map((entry) => entry.kind)).toEqual(['season', 'series']);
		expect(entries[0]!.key).toBe('s1');
		expect(entries[1]!.key).toBe('main');
	});

	it('没有季的系列仍然出一张系列卡，否则整部作品消失', () => {
		const entries = buildEntries([series('empty')], 'season');
		expect(entries).toHaveLength(1);
		expect(entries[0]!.kind).toBe('series');
	});

	it('成员系列不出系列卡，但独立季成卡并标注主系列', () => {
		const list = [
			series('main', { title: '主系列', mergedIds: ['member'] }),
			series('member', {
				title: '成员系列',
				seasonEntries: [season('ms1', { asEntry: true, subjectIds: [9] })],
			}),
		];
		const entries = buildEntries(list, 'season');
		expect(entries.map((entry) => entry.key)).toEqual(['main', 'ms1']);
		const memberEntry = entries[1]!;
		expect(memberEntry.kind).toBe('season');
		expect(memberEntry.hostTitle).toBe('主系列');
		// 收藏必须落到主系列，否则按系列视图里收藏内容会「消失」
		expect(memberEntry.mainSeriesId).toBe('main');
		expect(memberEntry.seriesId).toBe('member');
	});

	it('挂靠季（未独立且指向独立季）不单独成卡', () => {
		const list = [
			series('main', {
				seasonEntries: [season('host', { asEntry: true }), season('guest', { hostSeasonId: 'host' })],
			}),
		];
		const entries = buildEntries(list, 'season');
		expect(entries.map((entry) => entry.key)).toEqual(['host']);
	});
});

describe('季条目的字段与封面回落', () => {
	it('简介、日期、类型、状态为空时回落到系列主节点', () => {
		const list = [
			series('main', {
				title: '系列标题',
				description: '系列简介',
				date: [2020, 10],
				types: [1],
				status: 3,
				seasonEntries: [season('s1', { title: '第一季', asEntry: true })],
			}),
		];
		const [entry] = buildEntries(list, 'season');
		expect(entry).toMatchObject({
			title: '第一季',
			description: '系列简介',
			date: [2020, 10],
			types: [1],
			status: 3,
		});
	});

	it('季有值时优先用季自己的字段，不被系列覆盖', () => {
		const list = [
			series('main', {
				description: '系列简介',
				date: [2020, 10],
				types: [1],
				status: 3,
				seasonEntries: [
					season('s1', {
						asEntry: true,
						description: '季简介',
						date: [2024, 4],
						types: [5],
						status: 2,
					}),
				],
			}),
		];
		const [entry] = buildEntries(list, 'season');
		expect(entry).toMatchObject({ description: '季简介', date: [2024, 4], types: [5], status: 2 });
	});

	it('封面顺序：季首图 → 系列首图 → 同系列其它季首图', () => {
		const withSeason = series('a', {
			images: ['/cover-series.jpg'],
			seasonEntries: [season('s1', { asEntry: true, cover: '/cover-season.jpg' })],
		});
		expect(buildEntries([withSeason], 'season')[0]!.cover).toBe('/cover-season.jpg');

		const fallbackSeries = series('b', {
			images: ['/cover-series.jpg'],
			seasonEntries: [season('s2', { asEntry: true })],
		});
		expect(buildEntries([fallbackSeries], 'season')[0]!.cover).toBe('/cover-series.jpg');

		const fallbackSibling = series('c', {
			seasonEntries: [season('s3', { asEntry: true }), season('s4', { asEntry: true, cover: '/cover-s4.jpg' })],
		});
		expect(buildEntries([fallbackSibling], 'season')[0]!.cover).toBe('/cover-s4.jpg');
	});

	it('系列条目的封面同样回落到第一个有图的季', () => {
		const list = [
			series('main', {
				seasonEntries: [season('s1', { cover: '/season-cover.jpg' })],
			}),
		];
		const [entry] = buildEntries(list, 'series');
		expect(entry!.cover).toBe('/season-cover.jpg');
	});
});

describe('buildEntryPage', () => {
	it('按条目字段过滤、排序与分页', () => {
		const list = [
			series('a', {
				title: '乙动画',
				date: [2024, 4],
				seasonEntries: [season('s1', { asEntry: true, title: '乙 第一季' })],
			}),
			series('b', {
				title: '甲动画',
				date: [2023, 1],
				seasonEntries: [season('s2', { asEntry: true, title: '甲 第一季' })],
			}),
		];
		const page = buildEntryPage(list, 'season', '', { sortMode: 'date' }, 1, 1);
		expect(page.total).toBe(2);
		expect(page.items).toHaveLength(1);
		// 月份倒序：2024-04 在 2023-01 之前
		expect(page.items[0]!.key).toBe('s1');
	});

	it('按系列模式剔除合并成员，且已加载页数内保留前 N 页', () => {
		const list = [
			series('main', { title: '主系列', date: [2024, 5], mergedIds: ['member'] }),
			series('member', { title: '成员系列', date: [2024, 4] }),
			series('other', { title: '其它', date: [2024, 3] }),
		];
		const first = buildEntryPage(list, 'series', '', null, 1, 1);
		expect(first.items.map((entry) => entry.key)).toEqual(['main']);
		expect(first.total).toBe(2);

		const two = buildEntryPage(list, 'series', '', null, 2, 1);
		expect(two.items.map((entry) => entry.key)).toEqual(['main', 'other']);
	});

	it('空数据与非法页码给出空结果 / 回退第一页', () => {
		expect(buildEntryPage([], 'season', '', null, 3, 10)).toEqual({ items: [], total: 0 });
		const list = [series('only')];
		expect(buildEntryPage(list, 'series', '', null, 0, 0).items).toHaveLength(1);
	});

	it('关键词匹配季资料而不是系列字段', () => {
		const list = [
			series('a', {
				title: '某动画',
				description: '系列简介',
				seasonEntries: [
					season('s1', { asEntry: true, title: '第一季', description: '机器人战斗' }),
					season('s2', { asEntry: true, title: '第二季', description: '校园日常' }),
				],
			}),
		];
		const page = buildEntryPage(list, 'season', '校园', null, 1, 20);
		expect(page.items.map((entry) => entry.key)).toEqual(['s2']);
	});
});
