import { afterEach, describe, expect, it, vi } from 'vitest';
import { nextTick, ref } from 'vue';
import {
	applyStatusBarColor,
	installSystemBars,
	parseCssColor,
	readStatusBarColor,
	STATUS_BAR_COLOR_VARIABLE,
} from '@/native/systemBars';
import type { NativeShellBridge } from '@/native/bridge';

/**
 * 状态栏底色跟随主题。
 *
 * 页面背景是渐变，壳只能给状态栏一个纯色，所以每个主题在样式里单独算出
 * `--statusbar-bg`，由页面推给原生。这里测三件事：变量读得到、颜色确实送到桥、
 * 桥不可用时不抛错也不误报成功。
 */

function stubRoot(value: string) {
	const root = { nodeName: 'HTML' } as unknown as Element;
	vi.stubGlobal(
		'getComputedStyle',
		vi.fn(() => ({ getPropertyValue: () => value })),
	);
	return root;
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('readStatusBarColor', () => {
	it('读的是主题专门算出的状态栏变量', () => {
		const root = stubRoot('#0c0a14');
		expect(STATUS_BAR_COLOR_VARIABLE).toBe('--statusbar-bg');
		expect(readStatusBarColor(root)).toBe('#0c0a14');
	});

	it('变量缺失时返回空串，由调用方跳过推送', () => {
		const root = stubRoot('  ');
		expect(readStatusBarColor(root)).toBe('');
	});
});

describe('parseCssColor', () => {
	it('十六进制原样放行', () => {
		expect(parseCssColor('#0C0A14')).toBe('#0c0a14');
		expect(parseCssColor('#abc')).toBe('#aabbcc');
	});

	it('把 dart-sass 输出的百分比 rgb 转成十六进制', () => {
		// 真实输出长这样：`--statusbar-bg: rgb(43.4117647059% 34.2352941176% 90%)`
		expect(parseCssColor('rgb(43.4117647059% 34.2352941176% 90%)')).toBe('#6f57e6');
	});

	it('逗号写法与 0-255 数字也能转', () => {
		expect(parseCssColor('rgb(12, 10, 20)')).toBe('#0c0a14');
		expect(parseCssColor('rgba(12, 10, 20, 0.86)')).toBe('#0c0a14');
	});

	it('不认识的格式返回空串，由调用方跳过推送', () => {
		expect(parseCssColor('hsl(250 80% 60%)')).toBe('');
		expect(parseCssColor('')).toBe('');
		expect(parseCssColor('   ')).toBe('');
	});

	it('超界通道会被收敛而不是产出非法十六进制', () => {
		expect(parseCssColor('rgb(300 10 20)')).toBe('#ff0a14');
		expect(parseCssColor('rgb(120% 10 20)')).toBe('#ff0a14');
	});
});

describe('applyStatusBarColor', () => {
	it('把颜色原样交给桥', () => {
		const setStatusBarColor = vi.fn(() => '{"ok":true}');
		vi.stubGlobal('window', { __APP_NATIVE__: { setStatusBarColor } as Partial<NativeShellBridge> });
		expect(applyStatusBarColor('#123456')).toBe(true);
		expect(setStatusBarColor).toHaveBeenCalledWith('#123456');
	});

	it('浏览器里没有桥时返回 false，不抛错', () => {
		vi.stubGlobal('window', {});
		expect(() => applyStatusBarColor('#123456')).not.toThrow();
		expect(applyStatusBarColor('#123456')).toBe(false);
	});

	it('旧壳没有这个方法时同样静默跳过', () => {
		vi.stubGlobal('window', { __APP_NATIVE__: { platform: () => 'android' } });
		expect(applyStatusBarColor('#123456')).toBe(false);
	});

	it('空颜色不发请求：避免把主题默认值覆盖成透明色', () => {
		const setStatusBarColor = vi.fn(() => '{"ok":true}');
		vi.stubGlobal('window', { __APP_NATIVE__: { setStatusBarColor } });
		expect(applyStatusBarColor('')).toBe(false);
		expect(setStatusBarColor).not.toHaveBeenCalled();
	});
});

describe('installSystemBars', () => {
	it('启动推一次，主题变化后重推新配色', async () => {
		const colors = ['#0c0a14', '#0e1a2a'];
		let current = 0;
		vi.stubGlobal(
			'getComputedStyle',
			vi.fn(() => ({ getPropertyValue: () => colors[current] })),
		);
		vi.stubGlobal('document', { documentElement: { nodeName: 'HTML' } });
		const setStatusBarColor = vi.fn(() => '{"ok":true}');
		vi.stubGlobal('window', { __APP_NATIVE__: { setStatusBarColor } });

		const theme = ref('xingyezi');
		installSystemBars(() => theme.value);
		expect(setStatusBarColor).toHaveBeenLastCalledWith('#0c0a14');

		current = 1;
		theme.value = 'shenhailan';
		await nextTick();
		expect(setStatusBarColor).toHaveBeenLastCalledWith('#0e1a2a');
		expect(setStatusBarColor).toHaveBeenCalledTimes(2);
	});

	it('浏览器里根本不注册：省掉一次无意义的计算样式', () => {
		vi.stubGlobal('window', {});
		const getComputedStyleSpy = vi.fn();
		vi.stubGlobal('getComputedStyle', getComputedStyleSpy);
		installSystemBars(() => 'xingyezi');
		expect(getComputedStyleSpy).not.toHaveBeenCalled();
	});
});
