import { describe, expect, it } from 'vitest';
import { isSeasonEntry, normalizeHostSeasonId, normalizeSubjectIds } from '~shared/season-entry';

describe('季条目与挂靠纯函数', () => {
	it('isSeasonEntry 只读 asEntry，不在调用处重新推算', () => {
		const base = {
			id: 'a',
			title: '第一季',
			date: [] as [number?, number?],
			status: 0,
			types: [],
			hostSeasonId: '',
		};
		expect(isSeasonEntry({ ...base, subjectIds: [1], asEntry: true })).toBe(true);
		// 有绑定但 asEntry 显式为 false：以 asEntry 为准，不再按 subjectIds 猜
		expect(isSeasonEntry({ ...base, subjectIds: [1], asEntry: false })).toBe(false);
	});

	it('normalizeSubjectIds 只留正整数，去重但保留顺序', () => {
		expect(normalizeSubjectIds([12345, 12345, 0, -1, 'abc', 3.5, null, 67890])).toEqual([12345, 67890]);
		expect(normalizeSubjectIds(undefined)).toEqual([]);
		expect(normalizeSubjectIds('12345')).toEqual([]);
		expect(normalizeSubjectIds([5, 3, 5])).toEqual([5, 3]);
	});

	it('normalizeHostSeasonId：空串、自身、非独立季一律回落到「并入系列」', () => {
		expect(normalizeHostSeasonId('', ['b'])).toBe('');
		expect(normalizeHostSeasonId('a', [], 'a')).toBe('');
		// 目标不在独立季集合里：未独立季、悬空 id 都清空
		expect(normalizeHostSeasonId('b', [], 'a')).toBe('');
		expect(normalizeHostSeasonId('b', ['b'], 'a')).toBe('b');
		expect(normalizeHostSeasonId('c', ['b'], 'a')).toBe('');
		expect(normalizeHostSeasonId('deleted', ['b'], 'a')).toBe('');
	});
});
