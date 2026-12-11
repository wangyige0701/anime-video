import { describe, expect, it } from 'vitest';
import { describeBrowser } from '../../web/src/utils/device';
import { formatMoment } from '../../web/src/utils/format';

/**
 * 设备列表里的「这台是谁」。
 *
 * 这串文字只用于展示，不参与任何判定，但顺序写错就会永远只显示 `Safari`
 * （Edge 的 UA 里同时含 `Chrome`、`Safari`），所以按真实 UA 逐条钉住。
 */
describe('describeBrowser', () => {
	const UA = {
		edgeAndroid:
			'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Mobile Safari/537.36 EdgA/121.0.0.0',
		chromeAndroid:
			'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
		safariIos:
			'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1',
		firefoxWindows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0',
		edgeWindows:
			'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36 Edg/121.0.0.0',
	};

	it('Edge 先于 Chrome / Safari 命中', () => {
		expect(describeBrowser(UA.edgeWindows)).toEqual({ name: 'Edge', platform: 'Windows' });
		expect(describeBrowser(UA.edgeAndroid)).toEqual({ name: 'Edge', platform: 'Android' });
	});

	it('安卓与 iOS 的 Chrome 不会被当成 Safari', () => {
		expect(describeBrowser(UA.chromeAndroid)).toEqual({ name: 'Chrome', platform: 'Android' });
		expect(describeBrowser(UA.safariIos)).toEqual({ name: 'Safari', platform: 'iOS' });
	});

	it('Firefox 与后缀式 UA', () => {
		expect(describeBrowser(UA.firefoxWindows)).toEqual({ name: 'Firefox', platform: 'Windows' });
	});

	it('认不出来就叫浏览器，平台留空', () => {
		expect(describeBrowser('')).toEqual({ name: '浏览器', platform: '' });
		expect(describeBrowser('some-custom-client/1.0')).toEqual({ name: '浏览器', platform: '' });
	});
});

describe('formatMoment', () => {
	it('补零到分钟', () => {
		const ms = new Date(2026, 0, 5, 8, 7).getTime();
		expect(formatMoment(ms)).toBe('2026-01-05 08:07');
	});

	it('非法或缺失的时间戳给占位符，不显示 NaN', () => {
		expect(formatMoment(0)).toBe('—');
		expect(formatMoment(Number.NaN)).toBe('—');
	});
});
