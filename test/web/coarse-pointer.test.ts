import { afterEach, describe, expect, it, vi } from 'vitest';

/** 假视口：`useMediaQuery` 只用到 `window.matchMedia` 与它的 `change` 事件 */
function stubWindow(media: (query: string) => { matches: boolean }) {
	vi.stubGlobal('window', {
		matchMedia: (query: string) => ({ ...media(query), addEventListener() {} }),
	});
}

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
		const { useCoarsePointer } = await import('@/utils/device');
		expect(useCoarsePointer().value).toBe(false);
	});

	it('hover: none 环境按触屏处理', async () => {
		vi.resetModules();
		stubWindow(() => ({ matches: true }));
		const { useCoarsePointer } = await import('@/utils/device');
		expect(useCoarsePointer().value).toBe(true);
	});

	it('有 hover 能力时仍走悬停', async () => {
		vi.resetModules();
		stubWindow(() => ({ matches: false }));
		const { useCoarsePointer } = await import('@/utils/device');
		expect(useCoarsePointer().value).toBe(false);
	});
});

/**
 * 紧凑版面 = 窄屏 **或** 触屏。
 *
 * 首页过滤栏靠它决定「栏自己向上撑开」还是「悬停浮出」：
 * 只看 `(hover: none)` 会让窄窗口里的鼠标也走悬停，浮层就会盖住过滤栏自己的控件。
 */
describe('紧凑版面判定', () => {
	const stub = (narrow: boolean, coarse: boolean) => {
		vi.resetModules();
		stubWindow((query) => ({ matches: query.includes('max-width') ? narrow : coarse }));
	};

	afterEach(() => {
		vi.unstubAllGlobals();
		vi.resetModules();
	});

	it('宽屏 + 有 hover：不紧凑', async () => {
		stub(false, false);
		const { useCompactLayout } = await import('@/utils/device');
		expect(useCompactLayout().value).toBe(false);
	});

	it('窄屏 + 有 hover：仍按紧凑处理', async () => {
		stub(true, false);
		const { useCompactLayout } = await import('@/utils/device');
		expect(useCompactLayout().value).toBe(true);
	});

	it('宽屏 + 触屏（横屏手机）：按紧凑处理', async () => {
		stub(false, true);
		const { useCompactLayout } = await import('@/utils/device');
		expect(useCompactLayout().value).toBe(true);
	});
});
