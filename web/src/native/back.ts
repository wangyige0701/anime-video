import type { Router } from 'vue-router';

/**
 * 物理返回键（安卓壳）。
 *
 * 壳按下返回键时先执行 `window.__APP_HANDLE_BACK__()` 问页面「这次返回你处理吗」：
 *
 * - 页面内确实有上一页（`history.state.back` 有值，例如详情页 → 首页）→ 页面
 *   `router.back()` 并返回 `true`，壳不动作；
 * - 停在底部标签页（切换标签用 `replace`，不产生上一页）→ 返回 `false`，壳提示
 *   「再按一次退出」，第二次才真的关掉应用。
 *
 * 不用 `webView.canGoBack()` 判断：标签切换也会留下历史记录，返回键会一路退栈，
 * 既没有提示也退不到「预期的上一页」。
 */
export function installNativeBackHandler(router: Router) {
	if (typeof window === 'undefined') {
		return;
	}
	window.__APP_HANDLE_BACK__ = () => {
		const state = window.history.state as { back?: unknown } | null;
		if (typeof state?.back !== 'string' || state.back.length === 0) {
			return false;
		}
		void router.back();
		return true;
	};
}
