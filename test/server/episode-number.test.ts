import { describe, expect, it } from 'vitest';
import { formatEpisodeRange } from '~shared/episode-number';

/**
 * 集数标签：详情页与同步预览共用同一个拼法。
 *
 * 区间是「一个文件装了连续几集」的展示形式，结束值必须严格大于起始值，
 * 否则只显示单值——被手工改过的库文件不能让界面出现「第 3-1 集」。
 */
describe('集数标签', () => {
	it('单集只显示集号', () => {
		expect(formatEpisodeRange(1)).toBe('1');
		expect(formatEpisodeRange(0)).toBe('0');
		expect(formatEpisodeRange(18.5)).toBe('18.5');
	});

	it('合并集显示区间', () => {
		expect(formatEpisodeRange(1, 3)).toBe('1-3');
		expect(formatEpisodeRange(4, 6)).toBe('4-6');
	});

	it('结束值不大于起始值时按单集处理', () => {
		expect(formatEpisodeRange(3, 3)).toBe('3');
		expect(formatEpisodeRange(3, 1)).toBe('3');
		expect(formatEpisodeRange(3, Number.NaN)).toBe('3');
	});

	it('没有集号时返回空串，由调用方决定显示序号', () => {
		expect(formatEpisodeRange()).toBe('');
		expect(formatEpisodeRange(void 0, 3)).toBe('');
	});
});
