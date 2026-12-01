import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MOBILE_BREAKPOINT, isMobileWidth } from '@/utils/device';

/**
 * 断点对齐的守卫。
 *
 * `isMobileWidth()` 决定渲染侧边栏还是底部标签栏，CSS 媒体查询决定布局；
 * 两者数值必须一致，否则 768px 这一个像素上会出现「导航两边都没有」。
 */
const TOKEN_SCSS = new URL('../../web/src/scss/token.scss', import.meta.url);

describe('移动端断点', () => {
	it('768 及以下算移动端，与 max-width 语义一致', () => {
		expect(isMobileWidth(MOBILE_BREAKPOINT)).toBe(true);
		expect(isMobileWidth(MOBILE_BREAKPOINT - 1)).toBe(true);
		expect(isMobileWidth(MOBILE_BREAKPOINT + 1)).toBe(false);
	});

	it('SCSS 的 $mobile-width 与 JS 常量一致', () => {
		const matched = /\$mobile-width:\s*(\d+)px/.exec(readFileSync(TOKEN_SCSS, 'utf8'));
		expect(matched?.[1]).toBe(String(MOBILE_BREAKPOINT));
	});
});
