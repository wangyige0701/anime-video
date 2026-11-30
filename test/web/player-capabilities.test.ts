import { describe, expect, it, vi } from 'vitest';
import { readPlayerCapabilities, supportsNativeHls } from '../../web/src/player/state/capabilities';

describe('supportsNativeHls', () => {
	it('canPlayType 返回 may/probably 时视为支持', () => {
		expect(supportsNativeHls({ canPlayType: () => 'maybe' })).toBe(true);
		expect(supportsNativeHls({ canPlayType: () => 'probably' })).toBe(true);
	});

	it('空字符串、空目标与空对象都视为不支持', () => {
		expect(supportsNativeHls({ canPlayType: () => '' })).toBe(false);
		expect(supportsNativeHls(null)).toBe(false);
		expect(supportsNativeHls(undefined)).toBe(false);
	});

	it('使用 M3U8 的 MIME 类型探测', () => {
		const canPlayType = vi.fn(() => 'maybe');
		supportsNativeHls({ canPlayType });
		expect(canPlayType).toHaveBeenCalledWith('application/vnd.apple.mpegurl');
	});
});

describe('readPlayerCapabilities', () => {
	it('非浏览器环境不创建 video，也不抛出', () => {
		const capabilities = readPlayerCapabilities();
		expect(capabilities.nativeHls).toBe(false);
		expect(typeof capabilities.hls).toBe('boolean');
	});
});
