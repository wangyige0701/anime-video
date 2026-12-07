import type { DrawerProps } from 'element-plus';
import type { Component } from 'vue';

/**
 * `openDrawer()` 的参数。
 *
 * 与 `openDialog()` 的差别只有容器：抽屉没有页脚插槽，按钮由内容组件自己渲染，
 * 因此这里不提供 `buttons`——两套按钮声明混在一起只会让调用方猜「到底听谁的」。
 */
export interface OpenDrawerOptions {
	/** 内容组件；会额外收到 `dialog` 控制器（确认 / 取消 / 可关闭状态） */
	component: Component;
	/** 透传给内容组件的属性 */
	componentProps?: Record<string, unknown>;
	/** el-drawer 的属性；`modelValue` 由抽屉自己管理，不要传 */
	drawerProps?: Partial<DrawerProps> & { class?: string | string[] };
	/** 标题，等价于 `drawerProps.title`，单独提出来省一层嵌套 */
	title?: string;
}
