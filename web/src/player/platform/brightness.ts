/**
 * 屏幕亮度适配（全屏手势左半屏）。
 *
 * 只有原生壳能改窗口亮度：浏览器里没有对应能力，`applyBrightness()` 直接返回
 * false，调用方据此退回音量手势。壳里的实现改的是当前窗口的
 * `screenBrightness`，不写系统设置，因此不需要任何权限；`_NONE` 交还系统。
 */

import { callNative, getNativeBridge } from '@/native/bridge';

/** 是否支持调节亮度 */
export function isBrightnessSupported() {
	return typeof getNativeBridge()?.setBrightness === 'function';
}

/**
 * 读当前亮度（0..1）。
 *
 * 读不到（浏览器、桥失败）返回 null，调用方用 0.5 之类的中位值起步，
 * 不要当成 0 —— 那会让第一次左滑直接把画面压黑。
 */
export function readBrightness(): number | null {
	const bridge = getNativeBridge();
	if (typeof bridge?.getBrightness !== 'function') {
		return null;
	}
	const result = callNative(() => bridge.getBrightness!());
	if (!result?.ok || typeof result.value !== 'number' || !Number.isFinite(result.value)) {
		return null;
	}
	return Math.min(Math.max(result.value, 0), 1);
}

/** 设置亮度；传负数交还系统。返回是否真的生效 */
export function applyBrightness(value: number): boolean {
	const bridge = getNativeBridge();
	if (typeof bridge?.setBrightness !== 'function') {
		return false;
	}
	return callNative(() => bridge.setBrightness!(value))?.ok === true;
}

export const playerBrightness = {
	supported: isBrightnessSupported,
	read: readBrightness,
	apply: applyBrightness,
};
