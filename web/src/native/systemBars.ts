import { watch } from 'vue';

import { callNative, getNativeBridge } from './bridge';

/**
 * 状态栏底色跟随页面主题。
 *
 * 页面背景是「黑 + 基色」的两层渐变，而安卓壳只能给状态栏一个纯色：
 * 主题定义里单独算一份 `--statusbar-bg`（顶部渐变的中间值），这里把它推给原生。
 * 之所以不让原生自己算：壳不知道用户选了哪个配色，也不知道渐变怎么叠。
 *
 * 只在壳里存在。浏览器没有状态栏，`setStatusBarColor` 缺失时静默跳过，
 * 不抛错也不打日志——首屏每次都会调一次，报错只会刷屏。
 *
 * 不直接依赖主题 store：壳之外（浏览器、测试）不该为了一个状态栏把 pinia 拉进来，
 * 当前主题由调用方以 getter 传入。
 */
export const STATUS_BAR_COLOR_VARIABLE = '--statusbar-bg';

const HEX_PATTERN = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RGB_PATTERN = /^rgba?\(\s*([\d.]+)(%?)[\s,]+([\d.]+)(%?)[\s,]+([\d.]+)(%?)/i;

function toChannel(raw: string, percent: string): number {
	const value = Number(raw);
	if (!Number.isFinite(value)) {
		return -1;
	}
	const channel = percent ? (value / 100) * 255 : value;
	return Math.min(255, Math.max(0, Math.round(channel)));
}

/**
 * 把 CSS 颜色转成 `#rrggbb`。
 *
 * 必须转：`getComputedStyle` 读自定义属性拿到的是**声明原文**，dart-sass 现在把
 * `color.mix()` 输出成 `rgb(43.41% 34.23% 90%)` 这种百分比写法，而原生
 * `Color.parseColor` 只认十六进制。不转换的话桥会一直报「无法解析」。
 *
 * 只处理主题配色会用到的两种写法；其它格式（hsl、颜色函数）返回空串，
 * 由调用方跳过推送——状态栏停在上一层颜色，不会变成错误的色块。
 */
export function parseCssColor(value: string): string {
	const trimmed = value.trim();
	if (!trimmed) {
		return '';
	}
	if (HEX_PATTERN.test(trimmed)) {
		const body = trimmed.slice(1);
		// #abc → #aabbcc；八位带 alpha，状态栏不需要透明度，取前六位
		const expanded =
			body.length === 3
				? body
						.split('')
						.map((char) => char + char)
						.join('')
				: body.slice(0, 6);
		return `#${expanded.toLowerCase()}`;
	}
	const match = RGB_PATTERN.exec(trimmed);
	if (!match) {
		return '';
	}
	const channels = [toChannel(match[1], match[2]), toChannel(match[3], match[4]), toChannel(match[5], match[6])];
	if (channels.some((channel) => channel < 0)) {
		return '';
	}
	return `#${channels.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
}

/** 读当前主题的状态栏底色；样式未加载、变量缺失或格式不认识时返回空串 */
export function readStatusBarColor(root: Element): string {
	if (typeof getComputedStyle !== 'function') {
		return '';
	}
	return parseCssColor(getComputedStyle(root).getPropertyValue(STATUS_BAR_COLOR_VARIABLE));
}

/** 把颜色推给壳；返回是否真的送达（浏览器、旧壳都为 false） */
export function applyStatusBarColor(color: string): boolean {
	if (!color) {
		return false;
	}
	const bridge = getNativeBridge();
	if (typeof bridge?.setStatusBarColor !== 'function') {
		return false;
	}
	return callNative(() => bridge.setStatusBarColor!(color))?.ok === true;
}

/**
 * 启动时同步一次，之后跟随主题切换。
 *
 * 主题切换只改根节点的 class，变量值要等样式重算才读得到，所以 watch 用
 * `flush: 'post'`；同步 flush 会读到上一个主题的颜色。
 */
export function installSystemBars(getTheme: () => string) {
	if (!getNativeBridge()) {
		return;
	}
	const sync = () => applyStatusBarColor(readStatusBarColor(document.documentElement));
	sync();
	watch(getTheme, sync, { flush: 'post' });
}
