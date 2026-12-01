import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * 手持设备判定。
 *
 * 决定「只在电脑上提供」的入口是否渲染：配对码、AI / Bangumi 配置、Bangumi 同步。
 * 判错会导致手机上出现点了就失败的按钮，或者反过来把电脑端功能吞掉。
 */
describe('手持设备判定', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.resetModules();
	});

	it('没有 navigator 时按电脑处理', async () => {
		vi.stubGlobal('navigator', undefined);
		const { isHandheldDevice } = await import('@/utils/device');
		expect(isHandheldDevice()).toBe(false);
	});

	it.each([
		[
			'Windows Chrome',
			'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
		],
		[
			'macOS Safari',
			'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15',
		],
	])('%s 不算手持设备', async (_label, userAgent) => {
		vi.stubGlobal('navigator', { userAgent });
		const { isHandheldDevice } = await import('@/utils/device');
		expect(isHandheldDevice()).toBe(false);
	});

	it.each([
		['安卓手机', 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36'],
		[
			'安卓壳 WebView',
			'Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 Version/4.0 Chrome/131.0 Mobile Safari/537.36',
		],
		[
			'iPhone',
			'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1',
		],
		// iPadOS 13 起默认使用桌面 UA，只能靠 iPad 关键字兜住
		['iPad', 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Safari/604.1'],
	])('%s 算手持设备', async (_label, userAgent) => {
		vi.stubGlobal('navigator', { userAgent });
		const { isHandheldDevice } = await import('@/utils/device');
		expect(isHandheldDevice()).toBe(true);
	});

	it('壳里即使 UA 被改成桌面也按手持处理', async () => {
		vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0' });
		vi.stubGlobal('window', { __APP_NATIVE__: { platform: 'android' } });
		const { isHandheldDevice } = await import('@/utils/device');
		expect(isHandheldDevice()).toBe(true);
	});

	/**
	 * iPadOS 13 起 Safari 发的是桌面 UA，UA 里没有 `iPad`。
	 * 只按关键字判会把 iPad 当成 Mac，仅限电脑的入口就会出现在平板上。
	 */
	it('iPad 桌面 UA（Macintosh + 多点触摸）算手持设备', async () => {
		vi.stubGlobal('navigator', {
			userAgent:
				'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15',
			maxTouchPoints: 5,
		});
		const { isHandheldDevice } = await import('@/utils/device');
		expect(isHandheldDevice()).toBe(true);
	});

	it('Mac 桌面 UA 没有触摸点，不算手持设备', async () => {
		vi.stubGlobal('navigator', {
			userAgent:
				'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15',
			maxTouchPoints: 0,
		});
		const { isHandheldDevice } = await import('@/utils/device');
		expect(isHandheldDevice()).toBe(false);
	});

	it('与视口宽度无关：电脑缩小窗口仍算电脑', async () => {
		vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0' });
		const { isHandheldDevice, isMobileWidth } = await import('@/utils/device');
		expect(isMobileWidth(375)).toBe(true);
		expect(isHandheldDevice()).toBe(false);
	});
});
