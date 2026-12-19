import { WebRoute } from '~shared/web-route-config';

/**
 * 移动端路由切换的滑动动画判定。
 *
 * 只回答「这次切换该不该动、往哪边动」，不碰 DOM：
 * - 底部标签页之间的切换（首页 / 收藏 / 历史 / 设置，以及 TabBar 用 `replace` 跳到这些标签）
 *   是平级切换，不滑动；
 * - 其余页面跳转按历史记录序号判断方向：序号增大是前进（新页从右滑入），减小是返回
 *   （当前页向右滑出）。`replace` 打开的新页面（例如搜索页卡片）保持「前进」；
 * - 桌面与 `prefers-reduced-motion` 一律不动。
 */

/** 底部标签栏对应的路由：`Setting` 的子路由也属于设置标签，按路径前缀一并识别 */
const TAB_ROUTE_NAMES = new Set<string>([WebRoute.INDEX, WebRoute.Collect, WebRoute.History, WebRoute.Setting]);

export const ROUTE_TRANSITION_FORWARD = 'route-forward';
export const ROUTE_TRANSITION_BACK = 'route-back';

export interface RouteTransitionTarget {
	name?: unknown;
	path?: string;
	/** 路由记录；初始导航的 `matched` 为空 */
	matched?: readonly unknown[];
}

export interface RouteTransitionInput {
	from?: RouteTransitionTarget | null;
	to?: RouteTransitionTarget | null;
	/** 导航完成后 `history.state.position` */
	position?: number | null;
	/** 导航前记录的 `history.state.position` */
	previousPosition?: number | null;
	isMobile: boolean;
	reducedMotion?: boolean;
}

export function isTabRoute(route: RouteTransitionTarget): boolean {
	const name = typeof route.name === 'string' ? route.name : '';
	if (TAB_ROUTE_NAMES.has(name)) {
		return true;
	}
	const path = typeof route.path === 'string' ? route.path : '';
	return path === '/setting' || path.startsWith('/setting/');
}

function isPosition(value: unknown): value is number {
	return typeof value === 'number' && Number.isFinite(value);
}

export function resolveRouteTransitionName({
	from,
	to,
	position,
	previousPosition,
	isMobile,
	reducedMotion = false,
}: RouteTransitionInput): '' | typeof ROUTE_TRANSITION_FORWARD | typeof ROUTE_TRANSITION_BACK {
	if (!isMobile || reducedMotion) {
		return '';
	}
	if (!from || !to || !from.matched?.length || !to.matched?.length) {
		return '';
	}
	const fromTab = isTabRoute(from);
	const toTab = isTabRoute(to);
	if (fromTab && toTab) {
		return '';
	}
	const current = isPosition(position) ? position : null;
	const previous = isPosition(previousPosition) ? previousPosition : null;
	const isBack = current !== null && previous !== null && current < previous;
	// TabBar 用 replace 从详情/搜索等页面跳到底部标签：历史序号不变，也不该当成前进滑过去
	if (!isBack && current !== null && previous !== null && current === previous && toTab) {
		return '';
	}
	return isBack ? ROUTE_TRANSITION_BACK : ROUTE_TRANSITION_FORWARD;
}
