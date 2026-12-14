import { describe, expect, it } from 'vitest';
import { hostBadgeLoopDistance } from '../../web/src/utils/hostBadgeScroll';

describe('hostBadgeLoopDistance', () => {
	it('文字溢出时跨过整份文字和间隔', () => {
		expect(hostBadgeLoopDistance(120, 80, 16)).toBe(136);
	});

	it('文字刚好放下或宽于可见区域时不滚动', () => {
		expect(hostBadgeLoopDistance(80, 80, 16)).toBe(0);
		expect(hostBadgeLoopDistance(60, 80, 16)).toBe(0);
	});

	it('空文字和零宽区域不产生无效位移', () => {
		expect(hostBadgeLoopDistance(0, 0, 16)).toBe(0);
	});
});
