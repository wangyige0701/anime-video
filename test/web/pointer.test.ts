import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * 触屏判定。
 *
 * `(hover: none)` 决定浮层用点击还是悬停触发、tooltip 是否注册，
 * 判错会让选集/字幕面板在手机上完全打不开，所以单独守一道。
 */
describe('粗指针探测', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.resetModules();
	});

	it('没有 window 时按鼠标处理', async () => {
		const { useCoarsePointer } = await import('@/utils/pointer');
		expect(useCoarsePointer().value).toBe(false);
	});

	it('hover: none 环境按触屏处理', async () => {
		vi.resetModules();
		vi.stubGlobal('window', {
			matchMedia: () => ({ matches: true, addEventListener() {} }),
		});
		const { useCoarsePointer } = await import('@/utils/pointer');
		expect(useCoarsePointer().value).toBe(true);
	});

	it('有 hover 能力时仍走悬停', async () => {
		vi.resetModules();
		vi.stubGlobal('window', {
			matchMedia: () => ({ matches: false, addEventListener() {} }),
		});
		const { useCoarsePointer } = await import('@/utils/pointer');
		expect(useCoarsePointer().value).toBe(false);
	});
});
