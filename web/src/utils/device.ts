/**
 * 窄屏断点。
 *
 * 必须与 `scss/token.scss` 的 `$mobile-width` 完全一致：样式走 CSS 媒体查询，
 * 组件切换（侧边栏 / 底部标签栏）走这里，两边差 1px 就会出现「底部标签栏和侧边栏
 * 同时消失」或「同时出现」的瞬间。
 *
 * 取「小于等于」而不是「小于」：CSS 的 `max-width: 768px` 本身包含 768。
 */
export const MOBILE_BREAKPOINT = 768;

export function isMobileWidth(width: number) {
	return width <= MOBILE_BREAKPOINT;
}
