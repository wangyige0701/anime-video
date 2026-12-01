import { describe, expect, it } from 'vitest';
import { scrollHeightGap } from '@/utils/scroll';

/**
 * 触底距离。
 *
 * 这条判定守的是一个只在移动端出现的浮点陷阱：`clientHeight` 是取整值，
 * 而容器实际高度可能带小数（手机上常见 `1067.333`），浏览器允许的最大 `scrollTop`
 * 同样带小数，于是滚到最底时 `scrollTop + clientHeight` 仍然比 `scrollHeight`
 * 少零点几像素。用「两者相等」判定到底会一次都不成立——列表滚到底就不加载了。
 */
describe('滚动到底距离', () => {
	it('完全到底时为 0', () => {
		expect(scrollHeightGap(12280, 11213, 1067)).toBe(0);
	});

	it('手机上取整后的真实值应落在容差内', () => {
		// 真机实测：scrollTop 11212.667、clientHeight 1067、scrollHeight 12280
		const gap = scrollHeightGap(12280, 11212.6669921875, 1067);
		expect(gap).toBeGreaterThan(0);
		expect(gap).toBeLessThan(1);
	});

	it('回弹或过滚时返回负数', () => {
		expect(scrollHeightGap(1000, 1000, 0)).toBe(0);
		expect(scrollHeightGap(1000, 1100, 0)).toBeLessThan(0);
	});

	it('离底部还远时给出真实剩余距离', () => {
		expect(scrollHeightGap(5000, 1000, 800)).toBe(3200);
	});
});
