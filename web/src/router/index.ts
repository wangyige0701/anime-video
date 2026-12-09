import { createRouter, createWebHistory } from 'vue-router';
import { routes } from 'vue-router/auto-routes';
import { closeAllDialogs } from '@/utils/dialog';
import { closeAllDrawers } from '@/utils/drawer';
import { titleGuard } from './guard/title';
import { loadingGuard } from './loading';
import { scrollGuard } from './scroll';

const router = createRouter({
	history: createWebHistory(import.meta.env.BASE_URL),
	routes,
});

/**
 * 旧版季详情链接兼容。
 *
 * 季详情页现在与系列详情页同构：`/season/:seasonId/:name`，末段是季标题。
 * 以前发出去的 `/season/:seasonId`（书签、浏览历史、外部链接）会直接 404。
 * 这里用一条 redirect 记录接住它，先落到占位标题，页面拿到真实季标题后
 * 再用 `router.replace()` 把地址纠正回去（见季详情页的 title 同步 watch）。
 */
router.addRoute({
	path: '/season/:seasonId',
	name: 'LegacySeason',
	// `to.params` 在 typed-router 里是联合类型，按路径切片取 id 最省事
	redirect: (to) => ({ path: `/season/${to.path.replace('/season/', '')}/季` }),
});

titleGuard(router);
// 路由分包下载期间用全局遮罩提示，避免点开详情页时看起来「没反应」
loadingGuard(router);
// 滚动位置记忆：滚动容器是 App 里常驻的 el-scrollbar，原生 scrollBehavior 只认 window
scrollGuard(router);

// 对话框挂在 body 上，不属于路由树：切页后必须收掉，否则会盖在新页面上
router.afterEach(() => {
	closeAllDialogs();
	closeAllDrawers();
});

export default router;
