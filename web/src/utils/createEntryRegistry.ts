import {
	computed,
	getCurrentInstance,
	onActivated,
	onUnmounted,
	shallowRef,
	toValue,
	triggerRef,
	watchEffect,
	type MaybeRefOrGetter,
} from 'vue';
import { useRoute, type RouteLocationNormalizedLoaded } from 'vue-router';

/**
 * 「添加」动作的注册表。
 *
 * 悬浮工具在 `App.vue`（滚动状态与回到顶部都在那里），而「添加什么」是页面级的：
 * 首页是给片库添一部动画，详情页是给当前系列添一个季。页面挂载时注册、卸载时注销，
 * 工具组只读 `label` 与 `run`，不关心当前路由是哪个。
 *
 * **登记必须带上路由名，只有当前页面自己的登记才算数**（见 `useCreateEntryActionState()`）。
 * 早先按「栈顶」取，首页在 `keep-alive` 白名单里、切走后记录不会注销，于是收藏 / 历史 /
 * 设置 / 搜索这些**根本没登记过的页面**全都继承了首页的「添加动画」按钮。
 *
 * 单独成文件（不挂在 `createEntry.ts` 里）是为了让这段纯状态逻辑能被 `test/web/` 直接测：
 * 那个文件会导入抽屉组件（`.vue`），根测试环境不编译单文件组件。
 */
export interface CreateEntryAction {
	/** 按钮文案：首页「添加动画」、详情页「添加季」 */
	label: string;
	run: () => unknown | Promise<unknown>;
}

/**
 * 一条页面注册记录。
 *
 * `owner` 是每次调用的唯一标识：同一个页面可能被 `keep-alive` 反复激活，
 * 只有它能区分「这条记录还是不是我自己写的」。
 * `route` 是登记时所在的路由名，读取时只有与当前路由同名的那条才会被采纳。
 */
interface CreateEntryRegistration {
	owner: symbol;
	action: CreateEntryAction | null;
	route: string;
}

/**
 * 登记表（按页面分条，不是单个槽位）。
 *
 * 用单个 `current` 槽位的写法撑不住 `keep-alive`：首页从详情页返回时**不会重新挂载**，
 * `watchEffect` 的依赖（`editable`）也没变、不会重跑；详情页卸载时若把槽位清空，
 * 首页就再也写不回去，「添加动画」按钮从此消失。分条登记后详情页只删自己那条，
 * 首页那条仍在原处——而且每条都带自己的路由名，读取时按当前路由筛选，
 * 没登记过的页面拿不到任何动作。
 *
 * 表是普通数组、另配一个只用来通知的 `tick`：写表的 `watchEffect` 不能读到它自己会写的响应式值。
 * 用 ref 计版本号时 `version.value++` 本身就是「读 + 写」，effect 会把自己的写入当成依赖变化，
 * 首页与详情页同时存活时互相触发成死循环（Vue 报 Maximum recursive updates），
 * 渲染被中断后按钮文案就卡在旧值上。`triggerRef` 只通知订阅者、不读值，才不会被自己追踪。
 */
let stack: CreateEntryRegistration[] = [];
const tick = shallowRef(0);

/** 写表并通知：只有读 `tick` 的 `useCreateEntryActionState()` 会因此重算 */
function write(next: CreateEntryRegistration[]) {
	stack = next;
	triggerRef(tick);
}

/** 登记或覆盖：同一页面只保留一条，并排到末尾（同路由取最后一条时拿到的就是它） */
export function putRegistration(
	list: readonly CreateEntryRegistration[],
	owner: symbol,
	action: CreateEntryAction | null,
	route: string,
): CreateEntryRegistration[] {
	return [...list.filter((item) => item.owner !== owner), { owner, action, route }];
}

/** 注销：页面卸载只删自己那条，不碰别人留下的记录 */
export function dropRegistration(list: readonly CreateEntryRegistration[], owner: symbol): CreateEntryRegistration[] {
	const next = list.filter((item) => item.owner !== owner);
	return next.length === list.length ? [...list] : next;
}

/**
 * 某个路由的动作。
 *
 * 只认 `route` 与入参相同的那条（同路由取最后一条，兼容「同一页面重复登记」）。
 * 没有登记——收藏 / 历史 / 设置 / 搜索这类页面——就是 `null`，不会再借用别页的按钮。
 */
export function actionForRoute(list: readonly CreateEntryRegistration[], route: string): CreateEntryAction | null {
	const matched = list.filter((item) => item.route === route);
	return matched.at(-1)?.action ?? null;
}

/**
 * 路由名统一成字符串；`useRoute()` 在 setup 之外返回 `undefined` 时按空串处理（不匹配任何登记）。
 *
 * 导出是为了让 `App.vue` 的「点按钮时用哪个路由名」与读取时用的口径完全一致——
 * 两边各写一份 `typeof route.name === 'string'` 迟早会有一边忘了改。
 */
export function routeNameOf(route: RouteLocationNormalizedLoaded | undefined) {
	return typeof route?.name === 'string' ? route.name : '';
}

/**
 * 当前页面的动作。
 *
 * 是 hook 而不是模块级 computed：要读当前路由，只能在组件 `setup` 里拿到 `useRoute()`。
 * 返回的 computed 同时依赖登记表的 `tick` 与 `route.name`，切页或重新登记都会重算。
 */
export function useCreateEntryActionState() {
	const route = useRoute();
	return computed(() => {
		// 只读 `tick` 用来订阅登记表的变化；`triggerRef` 只通知、不读值，不会被自己追踪
		tick.value;
		return actionForRoute(stack, routeNameOf(route));
	});
}

/**
 * 在页面里注册「添加」动作。
 *
 * 必须在 `setup` 里调用：注销挂在组件的 `onUnmounted` 上，否则切页后按钮还会指向
 * 已经销毁的页面，点下去打开一个空抽屉。
 */
export function useCreateEntryAction(action: MaybeRefOrGetter<CreateEntryAction | null>) {
	const owner = Symbol('create-entry');
	const instance = getCurrentInstance();
	/**
	 * 自己的路由名在 `setup` 时取一次，之后不再跟着路由变化。
	 *
	 * 不能在 `put` 里读当前路由：首页在 `keep-alive` 白名单里，切走时 `watchEffect`
	 * （pre-flush）会先于 `onDeactivated` 重跑一次，那时读到的是**新**路由名，
	 * 首页的「添加动画」就被登记到收藏页名下了——实测就是这么漏过去的。
	 */
	const ownRoute = routeNameOf(useRoute());
	const put = () => {
		// 页面被 `keep-alive` 挂起时不再登记：它已经不在屏幕上，此时它的文案变化
		// 不该盖掉当前页面（首页与详情页共用同一份权限状态，`editable` 很容易被带着重算）。
		// 真正回到该页时由 `onActivated` 重新登记。
		if (instance?.isDeactivated) {
			return;
		}
		// 带上自己的路由名：只有当前页面自己的登记会被采纳，切页后别页的按钮不会漏过来
		write(putRegistration(stack, owner, toValue(action), ownRoute));
	};
	const stop = watchEffect(put);
	// 被缓存后重新激活时依赖没变、`watchEffect` 不会重跑：必须自己重新登记一次，
	// 否则停留期间权限或文案变化不会生效。
	onActivated(put);
	onUnmounted(() => {
		stop();
		write(dropRegistration(stack, owner));
	});
}

/** 由悬浮工具调用；动作自己处理权限与参数。路由名必须与登记时一致才有动作可跑 */
export async function runCreateEntry(route: string) {
	await actionForRoute(stack, route)?.run();
}
