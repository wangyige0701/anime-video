import { describe, expect, it } from 'vitest';
import { quarterRange, rangeChoices, toDateString, yearRange } from '@/utils/bangumiRange';

/**
 * 检索的时间范围。
 *
 * 这里守着三件容易差一天的事：季度边界、年份上界（次年 1 月 1 日）、跨年时胶囊列表。
 * 区间都是**上界开区间**——服务端发的是 `air_date: [">=from", "<to"]`，`to` 多算一天
 * 就会把下一季度的首日捞进来。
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
			key: 2024,
			label: '2024 年',
			caption: '2024 年新番',
			airDate: { from: '2024-01-01', to: '2025-01-01' },
		});
	});
});

describe('胶囊列表', () => {
	it('本季排第一，后面是含今年的最近五年', () => {
		const choices = rangeChoices(new Date(2026, 11, 7), 5);
		expect(choices.map((range) => range.key)).toEqual(['season', 2026, 2025, 2024, 2023, 2022]);
		expect(choices[0].label).toBe('本季');
	});

	it('年初打开时本季就是当年第一季度，不落到上一年', () => {
		const choices = rangeChoices(new Date(2027, 0, 1), 3);
		expect(choices[0].airDate.from).toBe('2027-01-01');
		expect(choices.map((range) => range.key)).toEqual(['season', 2027, 2026, 2025]);
	});
});

describe('日期格式化', () => {
	it('月与日都补零', () => {
		expect(toDateString(new Date(2026, 0, 5))).toBe('2026-01-05');
		expect(toDateString(new Date(2026, 11, 31))).toBe('2026-12-31');
	});
});
