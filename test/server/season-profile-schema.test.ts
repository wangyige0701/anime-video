import { describe, expect, it } from 'vitest';
import { seasonProfileSchema } from '~server/src/schema/season-profile';

describe('季资料写入参数', () => {
	it('状态 0 表示清除，可写状态 2/3/4 合法', () => {
		expect(seasonProfileSchema.safeParse({ status: 0 }).data).toEqual({ status: 0 });
		expect(seasonProfileSchema.safeParse({ status: 2 }).success).toBe(true);
		expect(seasonProfileSchema.safeParse({ status: 3 }).success).toBe(true);
		expect(seasonProfileSchema.safeParse({ status: 4 }).success).toBe(true);
	});

	it('筛选哨兵 1（全部）与越界状态被拒绝', () => {
		expect(seasonProfileSchema.safeParse({ status: 1 }).success).toBe(false);
		expect(seasonProfileSchema.safeParse({ status: 5 }).success).toBe(false);
		expect(seasonProfileSchema.safeParse({ status: -1 }).success).toBe(false);
		expect(seasonProfileSchema.safeParse({ status: 1.5 }).success).toBe(false);
		expect(seasonProfileSchema.safeParse({ status: '3' }).success).toBe(false);
	});

	it('日期 null 表示清除，年月范围受限', () => {
		expect(seasonProfileSchema.safeParse({ date: null }).data).toEqual({ date: null });
		expect(seasonProfileSchema.safeParse({ date: { year: 2025, month: 12 } }).success).toBe(true);
		expect(seasonProfileSchema.safeParse({ date: { year: 2025, month: 13 } }).success).toBe(false);
		expect(seasonProfileSchema.safeParse({ date: { year: 1899, month: 1 } }).success).toBe(false);
	});

	it('标题去首尾空白，且至少提交一个字段', () => {
		expect(seasonProfileSchema.safeParse({ title: '  第一季  ' }).data).toEqual({ title: '第一季' });
		expect(seasonProfileSchema.safeParse({}).success).toBe(false);
	});
});
