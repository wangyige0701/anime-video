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

/**
 * 「添加」动作的注册表。
 *
 * 悬浮工具在 `App.vue`（滚动状态与回到顶部都在那里），而「添加什么」是页面级的：
 * 首页是给片库添一部动画，详情页是给当前系列添一个季。页面挂载时注册、卸载时注销，
 * 工具组只读 `label` 与 `run`，不关心当前路由是哪个。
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
 */
interface CreateEntryRegistration {
	owner: symbol;
	action: CreateEntryAction | null;
}

/**
 * 注册栈。
 *
 * 不能用单个 `current` 槽位：首页在 `keep-alive` 白名单里，从详情页返回时它**不会重新挂载**，
 * `watchEffect` 的依赖（`editable`）也没变，不会重跑。若详情页卸载时把槽位清空，
 * 首页就再也不会写回去，「添加动画」按钮从此消失。
 * 改成按页面分条登记后，详情页卸载只删自己那条，栈顶自然回落成首页那条。
 *
 * 栈是普通数组、另配一个只用来通知的 `tick`：写栈的 `watchEffect` 不能读到它自己会写的响应式值。
 * 用 ref 计版本号时 `version.value++` 本身就是「读 + 写」，effect 会把自己的写入当成依赖变化，
 * 首页与详情页同时存活时互相触发成死循环（Vue 报 Maximum recursive updates），
 * 渲染被中断后按钮文案就卡在旧值上。`triggerRef` 只通知订阅者、不读值，才不会被自己追踪。
 */
let stack: CreateEntryRegistration[] = [];
const tick = shallowRef(0);

/** 写栈并通知：只有读 `tick` 的 `createEntryAction` 会因此重算 */
function write(next: CreateEntryRegistration[]) {
	stack = next;
	triggerRef(tick);
}

/** 登记或覆盖：同一页面只保留一条，并移到栈顶（复访时它就是当前页） */
export function putRegistration(
	list: readonly CreateEntryRegistration[],
	owner: symbol,
	action: CreateEntryAction | null,
): CreateEntryRegistration[] {
	return [...list.filter((item) => item.owner !== owner), { owner, action }];
}

/** 注销：页面卸载只删自己那条，不碰别人留下的记录 */
export function dropRegistration(list: readonly CreateEntryRegistration[], owner: symbol): CreateEntryRegistration[] {
	const next = list.filter((item) => item.owner !== owner);
	return next.length === list.length ? [...list] : next;
}

/** 栈顶动作：最后登记且仍存活的那个页面说了算，空记录同样会压住下面的页面 */
export function topAction(list: readonly CreateEntryRegistration[]): CreateEntryAction | null {
	return list.at(-1)?.action ?? null;
}

/** 当前页面提供的动作；没有注册时悬浮工具不显示「添加」项（手机与只读设备就是这种情况） */
export const createEntryAction = computed(() => {
	tick.value;
	return topAction(stack);
});

/**
 * 在页面里注册「添加」动作。
 *
 * 必须在 `setup` 里调用：注销挂在组件的 `onUnmounted` 上，否则切页后按钮还会指向
 * 已经销毁的页面，点下去打开一个空抽屉。
 */
export function useCreateEntryAction(action: MaybeRefOrGetter<CreateEntryAction | null>) {
	const owner = Symbol('create-entry');
	const instance = getCurrentInstance();
	const put = () => {
		// 页面被 `keep-alive` 挂起时不再抢栈顶：它已经不在屏幕上，此时它的文案变化
		// 不该盖掉当前页面（首页与详情页共用同一份权限状态，`editable` 很容易被带着重算）。
		// 真正回到该页时由 `onActivated` 重新登记。
		if (instance?.isDeactivated) {
			return;
		}
		write(putRegistration(stack, owner, toValue(action)));
	};
	const stop = watchEffect(put);
	// 被缓存后重新激活时依赖没变、`watchEffect` 不会重跑：必须自己重新顶回栈顶，
	// 否则会显示上一个页面的文案（详情页卸载后栈里只剩自己时也要走这一步）
	onActivated(put);
	onUnmounted(() => {
		stop();
		write(dropRegistration(stack, owner));
	});
}

/** 由悬浮工具调用；动作自己处理权限与参数 */
export async function runCreateEntry() {
	await topAction(stack)?.run();
}
