import { WebRoute } from '~shared/web-route-config';

/**
 * 动态参数页面的视图 key：资源 id 不变时返回同一个 key，变化时强制重建组件实例。
 *
 * 系列详情页与季详情页各自只有一个路由记录：从 A 点进 B（例如搜索页用 `replace`
 * 打开后返回）只改变路径参数，Vue Router 默认复用组件实例，`setup` / `onMounted`
 * 只在首次进入时执行，返回上一个页面后数据仍停留在刚离开的那一个。
 *
 * 系列页用 `seriesId`、季页用 `seasonId`：季详情页会自动把末段占位标题替换成真实
 * 标题（`router.replace` 同一个 seasonId），key 不变因此不会重复拉取页面数据。
 * 其余页面返回 `undefined`，保持默认行为（首页仍在 keep-alive 白名单中）。
 */
export function viewKeyOf(route: { name?: unknown; params?: Record<string, unknown> }): string | undefined {
	const name = typeof route.name === 'string' ? route.name : '';
	if (name === WebRoute.DETAIL) {
		return `detail:${String(route.params?.seriesId ?? '')}`;
	}
	if (name === WebRoute.SEASON) {
		return `season:${String(route.params?.seasonId ?? '')}`;
	}
	return void 0;
}
