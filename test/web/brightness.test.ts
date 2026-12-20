import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NativeShellBridge } from '../../web/src/native/bridge';
import {
	applyBrightness,
	isBrightnessSupported,
	playerBrightness,
	readBrightness,
} from '../../web/src/player/platform/brightness';

/**
 * 屏幕亮度适配：只有原生壳能改窗口亮度，浏览器里必须整体退回（手势改音量）。
 * 读到的值要夹到 0..1，壳返回失败或非法值时退回 null，不能把画面压黑。
 */

function bridge(overrides: Partial<NativeShellBridge> = {}): NativeShellBridge {
	return {
		platform: () => 'android',
		appVersion: () => '1.0.0',
		saveImage: () => '{"ok":true}',
		keepScreenOn: () => '{"ok":true}',
		...overrides,
	};
}

function stubBridge(value: NativeShellBridge | undefined) {
	vi.stubGlobal('window', value ? { __APP_NATIVE__: value } : {});
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('亮度能力判定', () => {
	it('浏览器里没有桥时不支持亮度调节', () => {
		stubBridge(void 0);
		expect(isBrightnessSupported()).toBe(false);
		expect(readBrightness()).toBeNull();
		expect(applyBrightness(0.5)).toBe(false);
	});

	it('壳没有 setBrightness 时视为不支持', () => {
		stubBridge(bridge({ getBrightness: () => '{"ok":true,"value":0.5}' }));
		expect(isBrightnessSupported()).toBe(false);
		// 没有 set 却有 get 时仍可读回当前亮度，但整体能力判定按 set 为准
		expect(readBrightness()).toBe(0.5);
		expect(playerBrightness.supported()).toBe(false);
	});

	it('壳提供 setBrightness 时支持亮度调节', () => {
		stubBridge(bridge({ setBrightness: () => '{"ok":true}' }));
		expect(isBrightnessSupported()).toBe(true);
		expect(playerBrightness.supported()).toBe(true);
	});
});

describe('读取亮度', () => {
	it('返回壳给的数值，并夹在 0..1 之间', () => {
		stubBridge(bridge({ getBrightness: () => '{"ok":true,"value":0.35}' }));
		expect(readBrightness()).toBe(0.35);
		stubBridge(bridge({ getBrightness: () => '{"ok":true,"value":1.8}' }));
		expect(readBrightness()).toBe(1);
		stubBridge(bridge({ getBrightness: () => '{"ok":true,"value":-0.4}' }));
		expect(readBrightness()).toBe(0);
	});

	it('壳失败、值缺失、非有限数或非 JSON 时返回 null', () => {
		stubBridge(bridge());
		expect(readBrightness()).toBeNull();

		const badResults = [
			'{"ok":false}',
			'{"ok":false,"value":0.5}',
			'{"ok":true}',
			'{"ok":true,"value":"0.5"}',
			'{"ok":true,"value":null}',
			'not-json',
			'',
		];
		for (const raw of badResults) {
			stubBridge(bridge({ getBrightness: () => raw }));
			expect(readBrightness(), raw).toBeNull();
		}
	});

	it('壳方法抛异常时按读取失败处理', () => {
		stubBridge(
			bridge({
				getBrightness: () => {
					throw new Error('bridge failed');
				},
			}),
		);
		expect(readBrightness()).toBeNull();
	});
});

describe('设置亮度', () => {
	it('把请求的亮度原样交给壳，允许负数表示交还系统', () => {
		const setBrightness = vi.fn(() => '{"ok":true}');
		stubBridge(bridge({ setBrightness }));
		expect(applyBrightness(0.6)).toBe(true);
		expect(applyBrightness(-1)).toBe(true);
		expect(setBrightness.mock.calls).toEqual([[0.6], [-1]]);
	});

	it('壳拒绝、返回非法 JSON 或抛异常时返回 false', () => {
		stubBridge(bridge({ setBrightness: () => '{"ok":false}' }));
		expect(applyBrightness(0.5)).toBe(false);

		stubBridge(bridge({ setBrightness: () => '' }));
		expect(applyBrightness(0.5)).toBe(false);

		stubBridge(
			bridge({
				setBrightness: () => {
					throw new Error('bridge failed');
				},
			}),
		);
		expect(applyBrightness(0.5)).toBe(false);
	});

	it('playerBrightness 暴露的方法与独立函数一致', () => {
		const setBrightness = vi.fn(() => '{"ok":true}');
		stubBridge(bridge({ getBrightness: () => '{"ok":true,"value":0.25}', setBrightness }));
		expect(playerBrightness.read()).toBe(0.25);
		expect(playerBrightness.apply(0.4)).toBe(true);
		expect(setBrightness).toHaveBeenCalledWith(0.4);
	});
});
