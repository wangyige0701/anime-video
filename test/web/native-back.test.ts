import { afterEach, describe, expect, it, vi } from 'vitest';
import { installNativeBackHandler } from '../../web/src/native/back';

/**
 * 物理返回的分配规则。
 *
 * 壳按下返回键时只问页面一句「这次返回你处理吗」：页面内确实有上一页（嵌套路由，
 * 例如详情页 → 首页）才回退；停在底部标签页时交回壳做「再按一次退出」。
 * 标签切换用 `replace`，所以标签之间不会留下上一页。
 */

type FakeRouter = { back: ReturnType<typeof vi.fn> };

function setup(historyState: unknown) {
	const router: FakeRouter = { back: vi.fn() };
	vi.stubGlobal('window', { history: { state: historyState } });
	installNativeBackHandler(router as unknown as Parameters<typeof installNativeBackHandler>[0]);
	return router;
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('installNativeBackHandler', () => {
	it('有上一页时交给页面回退', () => {
		const router = setup({ back: '/' });
		expect(window.__APP_HANDLE_BACK__?.()).toBe(true);
		expect(router.back).toHaveBeenCalledTimes(1);
	});

	it('没有上一页（标签页）时交回壳，不消费返回', () => {
		const router = setup({ back: null });
		expect(window.__APP_HANDLE_BACK__?.()).toBe(false);
		expect(router.back).not.toHaveBeenCalled();
	});

	it('history 状态缺失或异常时也不消费返回', () => {
		const router = setup(undefined);
		expect(window.__APP_HANDLE_BACK__?.()).toBe(false);
		expect(router.back).not.toHaveBeenCalled();
		expect(() => setup({ back: 42 }).back).not.toThrow();
	});
});
