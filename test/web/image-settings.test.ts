import { describe, expect, it } from 'vitest';
import {
	IMAGE_MIN_BYTES,
	IMAGE_PIXEL_RATIO,
	describeImageMinBytes,
	describeImagePixelRatio,
	normalizeImageMinBytes,
	normalizeImagePixelRatio,
} from '../../web/src/utils/imageSettings';

/**
 * 设置页的压缩阈值。
 *
 * 阈值决定「多大的图才值得压」：给到 0 会让小图标也走一遍解码重编码，给到越界值会让
 * 滑块与压缩逻辑对不上。规则都在 `normalizeImageMinBytes()`，用用例钉住上下限与步长。
 */
describe('normalizeImageMinBytes', () => {
	it('缺省与非法值回落到默认阈值', () => {
		expect(normalizeImageMinBytes(void 0)).toBe(IMAGE_MIN_BYTES.default);
		expect(normalizeImageMinBytes(null)).toBe(IMAGE_MIN_BYTES.default);
		expect(normalizeImageMinBytes(Number.NaN)).toBe(IMAGE_MIN_BYTES.default);
		expect(normalizeImageMinBytes('300')).toBe(IMAGE_MIN_BYTES.default);
	});

	it('不能低到「什么都压」：下限 50KB', () => {
		expect(normalizeImageMinBytes(0)).toBe(IMAGE_MIN_BYTES.min);
		expect(normalizeImageMinBytes(-1024)).toBe(IMAGE_MIN_BYTES.min);
		expect(IMAGE_MIN_BYTES.min).toBe(50 * 1024);
	});

	it('上限 2000KB，超出按上限取', () => {
		expect(normalizeImageMinBytes(8 * 1024 * 1024)).toBe(IMAGE_MIN_BYTES.max);
		expect(IMAGE_MIN_BYTES.max).toBe(2000 * 1024);
	});

	it('对齐到 10KB 步长', () => {
		expect(normalizeImageMinBytes(203 * 1024)).toBe(200 * 1024);
		expect(normalizeImageMinBytes(205 * 1024)).toBe(210 * 1024);
		expect(normalizeImageMinBytes(IMAGE_MIN_BYTES.default)).toBe(IMAGE_MIN_BYTES.default);
	});

	it('展示文案按 KB 取整', () => {
		expect(describeImageMinBytes(200 * 1024)).toBe('200 KB');
		expect(describeImageMinBytes(IMAGE_MIN_BYTES.min)).toBe('50 KB');
	});
});

/**
 * 清晰度倍数。
 *
 * 它决定「压到多少像素」：调低省流量、调高更接近原图。规则同样收在纯函数里，
 * 保证滑块、存储与压缩逻辑拿到的是同一个值。
 */
describe('normalizeImagePixelRatio', () => {
	it('缺省与非法值回落到默认倍数', () => {
		expect(normalizeImagePixelRatio(void 0)).toBe(IMAGE_PIXEL_RATIO.default);
		expect(normalizeImagePixelRatio(null)).toBe(IMAGE_PIXEL_RATIO.default);
		expect(normalizeImagePixelRatio(Number.NaN)).toBe(IMAGE_PIXEL_RATIO.default);
		expect(normalizeImagePixelRatio('3')).toBe(IMAGE_PIXEL_RATIO.default);
		expect(IMAGE_PIXEL_RATIO.default).toBe(2.5);
	});

	it('夹到 1–4', () => {
		expect(normalizeImagePixelRatio(0.2)).toBe(IMAGE_PIXEL_RATIO.min);
		expect(normalizeImagePixelRatio(10)).toBe(IMAGE_PIXEL_RATIO.max);
	});

	it('对齐到 0.5 档', () => {
		expect(normalizeImagePixelRatio(2.2)).toBe(2);
		expect(normalizeImagePixelRatio(2.3)).toBe(2.5);
		expect(normalizeImagePixelRatio(3.9)).toBe(4);
	});

	it('展示文案带 x', () => {
		expect(describeImagePixelRatio(2.5)).toBe('2.5x');
		expect(describeImagePixelRatio(3)).toBe('3x');
	});
});
