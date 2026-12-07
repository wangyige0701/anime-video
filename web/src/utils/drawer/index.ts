import type { App } from 'vue';
import type { OpenDrawerOptions } from './types';
import { createApp, h, ref, shallowReactive } from 'vue';
import { pinia } from '@/stores/pinia';
import { DialogCanceled, DialogManager } from '@/utils/dialog';
import { releaseDevtoolsApp } from '@/utils/dialog/devtools';
import DrawerHost from './DrawerHost.vue';

export type { OpenDrawerOptions } from './types';

/** 已打开抽屉的关闭入口，路由切走时统一收掉 */
const closers = new Set<() => void>();

/**
 * 以 Promise 的方式打开抽屉。
 *
 * 与 `openDialog()` 的约定完全一致（`confirm(data)` → resolve，关闭 → `DialogCanceled`），
 * 这样调用方只关心「抽屉还是对话框」，不关心挂载细节。区别在容器与页脚归属：
 * el-drawer 没有 footer 插槽，按钮由内容组件自己渲染，因此这里不接收 `buttons`。
 *
 * 为什么要有这一套而不是复用对话框：新建流程的内容是「目录 → 检索 → 确认」的长表单，
 * 抽屉从右侧滑出、可占满高度，用户在检索与确认之间来回改时不会被居中弹窗的固定高度切掉。
 */
export function openDrawer<T = void>(options: OpenDrawerOptions): Promise<T> {
	const container = document.createElement('div');
	document.body.appendChild(container);

	const visible = ref(true);
	const drawerProps = shallowReactive<Record<string, unknown>>({ ...options.drawerProps });
	if (options.title) {
		drawerProps.title = options.title;
	}

	/** 调用方声明过的可关闭状态：`unclosable()` 之后要能原样恢复 */
	const closableProps = {
		showClose: drawerProps.showClose ?? true,
		closeOnClickModal: drawerProps.closeOnClickModal ?? true,
		closeOnPressEscape: drawerProps.closeOnPressEscape ?? true,
	};

	let app: App | null = null;
	let settled = false;
	let destroyed = false;

	let resolveDrawer!: (value: T) => void;
	let rejectDrawer!: (error: unknown) => void;
	const result = new Promise<T>((resolve, reject) => {
		resolveDrawer = resolve;
		rejectDrawer = reject;
	});
	// 取消是正常路径：调用方忘记 catch 时也不产生未处理拒绝
	void result.catch(() => {});

	const manager = new DialogManager<T>({
		confirm(data) {
			finish(() => resolveDrawer(data));
		},
		cancel() {
			finish(() => rejectDrawer(new DialogCanceled()));
		},
		// 页脚在内容组件里，宿主没有按钮可替换；保留接口是为了让内容组件拿到同一个控制器类型
		setButtons() {},
		setClosable(closable) {
			Object.assign(
				drawerProps,
				closable ? closableProps : { showClose: false, closeOnClickModal: false, closeOnPressEscape: false },
			);
		},
	});

	function finish(settle: () => void) {
		if (settled) {
			return;
		}
		settled = true;
		settle();
		visible.value = false;
	}

	const closeFromOutside = () => finish(() => rejectDrawer(new DialogCanceled()));
	closers.add(closeFromOutside);

	function destroy() {
		if (destroyed) {
			return;
		}
		destroyed = true;
		closers.delete(closeFromOutside);
		if (app) {
			releaseDevtoolsApp(app);
			app.unmount();
			app = null;
		}
		container.remove();
	}

	/** 用户从 X / Esc / 遮罩关闭时没人调 confirm/cancel，这里补一次拒绝 */
	function handleClosed() {
		finish(() => rejectDrawer(new DialogCanceled()));
		destroy();
	}

	app = createApp({
		render: () =>
			h(DrawerHost, {
				visible: visible.value,
				component: options.component,
				componentProps: { dialog: manager, ...options.componentProps },
				drawerProps,
				onClosed: handleClosed,
				'onUpdate:visible': (value: boolean) => {
					visible.value = value;
				},
			}),
	});
	app.use(pinia);
	app.mount(container);

	return result;
}

/** 关闭全部抽屉：切页后抽屉还挂在 body 上会盖住新页面 */
export function closeAllDrawers() {
	for (const close of [...closers]) {
		close();
	}
}
