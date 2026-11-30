import { describe, expect, it } from 'vitest';
import { getTimelineRatio } from '../../web/src/video/timeline';

describe('getTimelineRatio', () => {
	it('按轨道左边界与宽度换算比例', () => {
		expect(getTimelineRatio(150, 100, 100)).toBe(0.5);
		expect(getTimelineRatio(100, 100, 100)).toBe(0);
		expect(getTimelineRatio(200, 100, 100)).toBe(1);
	});

	it('超出轨道左右边界时收敛到 0..1', () => {
		expect(getTimelineRatio(0, 100, 100)).toBe(0);
		expect(getTimelineRatio(500, 100, 100)).toBe(1);
	});

	it('宽度为 0、元素未布局或数值非法时返回 null', () => {
		expect(getTimelineRatio(150, 100, 0)).toBeNull();
		expect(getTimelineRatio(150, 100, -10)).toBeNull();
		expect(getTimelineRatio(Number.NaN, 100, 100)).toBeNull();
	});
});
