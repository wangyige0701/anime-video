import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 流光占位相位：所有占位块必须共用同一条时间轴，否则插入时各闪各的。
 * 这里用假时钟固定模块加载时刻，验证负延迟按「已流逝时间 % 周期」换算，
 * 以及 CSS 变量读不到或非法时退回 1.8s，不会停住动画。
 */

let now = 0;
let rawDuration = '';
let propertyReads = 0;

async function loadShimmer(options: { startedAt?: number; duration?: string } = {}) {
	now = options.startedAt ?? 1000;
	rawDuration = options.duration ?? '';
	propertyReads = 0;
	vi.stubGlobal('document', { documentElement: {} });
	vi.stubGlobal('getComputedStyle', () => ({
		getPropertyValue(name: string) {
			expect(name).toBe('--shimmer-duration');
			propertyReads += 1;
			return rawDuration;
		},
	}));
	return await import('../../web/src/utils/shimmer');
}

beforeEach(() => {
	vi.resetModules();
	vi.spyOn(performance, 'now').mockImplementation(() => now);
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	vi.resetModules();
});

describe('shimmerPhase', () => {
	it('读不到样式变量时按 1.8s 周期计算负延迟', async () => {
		const { shimmerPhase } = await loadShimmer();
		now = 1450;
		expect(shimmerPhase()).toBe('-450ms');
		// 超过一个周期后从头开始扫
		now = 2900;
		expect(shimmerPhase()).toBe('-100ms');
	});

	it('支持秒与毫秒单位，并顺手去掉空白', async () => {
		const seconds = await loadShimmer({ duration: ' 2s ' });
		now = 3500;
		expect(seconds.shimmerPhase()).toBe('-500ms');

		vi.resetModules();
		const milliseconds = await loadShimmer({ duration: '900ms' });
		now = 2000;
		expect(milliseconds.shimmerPhase()).toBe('-100ms');
	});

	it('变量为 0、非数字或负数时退回默认周期', async () => {
		for (const duration of ['', '0s', 'abc', '-2s']) {
			vi.resetModules();
			const { shimmerPhase } = await loadShimmer({ duration });
			now = 2000;
			expect(shimmerPhase(), duration).toBe('-1000ms');
		}
	});

	it('周期只读取一次，读后样式变化不影响后续相位', async () => {
		const { shimmerPhase } = await loadShimmer({ duration: '2s' });
		now = 1500;
		expect(shimmerPhase()).toBe('-500ms');

		rawDuration = '900ms';
		now = 2000;
		// 仍按首次读到的 2s：1000 % 2000 = 1000，而不是 1000 % 900 = 100
		expect(shimmerPhase()).toBe('-1000ms');
		expect(propertyReads).toBe(1);
	});
});
