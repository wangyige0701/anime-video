import { describe, expect, it } from 'vitest';
import {
	EARLIEST_RANGE_YEAR,
	quarterKeyOf,
	quarterOfYearRange,
	quarterRange,
	rangeChoice,
	rangeChoices,
	toDateString,
	yearChoices,
	yearKeyOf,
	yearRange,
} from '@/utils/bangumiRange';

/**
 * 检索的时间范围。
 *
 * 这里守着三件容易差一天的事：季度边界、年份上界（次年 1 月 1 日）、跨年时胶囊列表。
 * 区间都是**上界开区间**——服务端发的是 `air_date: [">=from", "<to"]`，`to` 多算一天
 * 就会把下一季度的首日捞进来。
 *
 * 「某年某季」的 key 是 `2024-Q2` 这种形式：胶囊（`season` / `2024`）与面板选出的季度
 * 必须互不相等，否则选中 2024 年 Q2 会把「2024 年」胶囊也点亮。
 */

describe('季度区间', () => {
	it('10 月属于第四季度：10-01 到次年 01-01', () => {
		const range = quarterRange(new Date(2026, 9, 15));
		expect(range.airDate).toEqual({ from: '2026-10-01', to: '2027-01-01' });
		expect(range.caption).toBe('2026 年 10 月新番');
		expect(range.key).toBe('season');
	});

	it('3 月 31 日仍在第一季度，上界是 4 月 1 日', () => {
		expect(quarterRange(new Date(2026, 2, 31)).airDate).toEqual({ from: '2026-01-01', to: '2026-04-01' });
	});

	it('4 月 1 日切到第二季度，不会把 4 月算进第一季度', () => {
		expect(quarterRange(new Date(2026, 3, 1)).airDate).toEqual({ from: '2026-04-01', to: '2026-07-01' });
	});

	it('12 月 31 日的上界跨年到次年 1 月 1 日', () => {
		expect(quarterRange(new Date(2026, 11, 31)).airDate).toEqual({ from: '2026-10-01', to: '2027-01-01' });
	});
});

describe('年份区间', () => {
	it('整年是 01-01 到次年 01-01', () => {
		expect(yearRange(2024)).toEqual({
			key: '2024',
			label: '2024 年',
			caption: '2024 年新番',
			airDate: { from: '2024-01-01', to: '2025-01-01' },
		});
	});
});

describe('胶囊列表', () => {
	it('本季排第一，后面是含今年的最近五年', () => {
		const choices = rangeChoices(new Date(2026, 11, 7), 5);
		expect(choices.map((range) => range.key)).toEqual(['season', '2026', '2025', '2024', '2023', '2022']);
		expect(choices[0].label).toBe('本季');
	});

	it('年初打开时本季就是当年第一季度，不落到上一年', () => {
		const choices = rangeChoices(new Date(2027, 0, 1), 3);
		expect(choices[0].airDate.from).toBe('2027-01-01');
		expect(choices.map((range) => range.key)).toEqual(['season', '2027', '2026', '2025']);
	});
});

describe('某年某季', () => {
	it('4 月起始的季度是 04-01 ~ 07-01，标签与说明都用起始月', () => {
		const range = quarterOfYearRange(2016, 2);
		expect(range.key).toBe('2016-Q2');
		expect(range.label).toBe('2016 年 4 月');
		expect(range.caption).toBe('2016 年 4 月新番');
		expect(range.airDate).toEqual({ from: '2016-04-01', to: '2016-07-01' });
	});

	it('第四季度的上界跨年到次年 1 月 1 日', () => {
		expect(quarterOfYearRange(2026, 4).airDate).toEqual({ from: '2026-10-01', to: '2027-01-01' });
	});

	it('第一季度与整年的下界相同，但 key 不同', () => {
		expect(quarterOfYearRange(2026, 1).airDate.from).toBe('2026-01-01');
		expect(quarterKeyOf(2026, 1)).not.toBe(yearKeyOf(2026));
	});
});

describe('年份选择器', () => {
	it('今年排第一，倒序落到 1960', () => {
		const years = yearChoices(new Date(2026, 11, 7));
		expect(years[0]).toBe(2026);
		expect(years[years.length - 1]).toBe(EARLIEST_RANGE_YEAR);
		expect(years).toHaveLength(2026 - EARLIEST_RANGE_YEAR + 1);
	});

	it('覆盖胶囊里的每一年，胶囊之外的年份也能选到', () => {
		const now = new Date(2026, 11, 7);
		const years = new Set(yearChoices(now));
		const chipYears = rangeChoices(now, 5)
			.map((range) => range.key)
			.filter((key) => key !== 'season')
			.map(Number);
		expect(chipYears.every((year) => years.has(year))).toBe(true);
		expect(years.has(1990)).toBe(true);
	});
});

describe('按 key 还原区间', () => {
	it('整年的上界是次年 1 月 1 日', () => {
		expect(rangeChoice(yearKeyOf(2013), new Date(2026, 11, 7)).airDate).toEqual({
			from: '2013-01-01',
			to: '2014-01-01',
		});
	});

	it('季度 key 还原出同一季的开区间', () => {
		expect(rangeChoice(quarterKeyOf(2016, 3), new Date(2026, 11, 7)).airDate).toEqual({
			from: '2016-07-01',
			to: '2016-10-01',
		});
	});

	it('season 始终按传入时间算当前季度', () => {
		const range = rangeChoice('season', new Date(2026, 3, 2));
		expect(range.key).toBe('season');
		expect(range.airDate).toEqual({ from: '2026-04-01', to: '2026-07-01' });
	});

	it('解析不出来的 key 回落本季，而不是抛错或查空', () => {
		const fallback = rangeChoice('2024-Q5' as never, new Date(2026, 3, 2));
		expect(fallback.key).toBe('season');
		expect(fallback.airDate).toEqual({ from: '2026-04-01', to: '2026-07-01' });
	});
});

describe('日期格式化', () => {
	it('月与日都补零', () => {
		expect(toDateString(new Date(2026, 0, 5))).toBe('2026-01-05');
		expect(toDateString(new Date(2026, 11, 31))).toBe('2026-12-31');
	});
});
