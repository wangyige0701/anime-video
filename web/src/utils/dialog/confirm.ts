import ConfirmDialog from '@/components/common/ConfirmDialog.vue';
import { openDialog } from './index';

/** `confirmDialog()` 的参数：只有说明文字是必填，其余按场景给默认值 */
export interface ConfirmDialogOptions {
	/** 标题，一句话点明操作对象（「撤销配对」「清除全部配对」） */
	title: string;
	/** 说明文字：把后果写清楚，别只写「确定吗」 */
	message: string;
	confirmText?: string;
	cancelText?: string;
	/** 危险操作（撤销、删除）用，确认按钮走 danger 色 */
	danger?: boolean;
}

/**
 * 通用二次确认。
 *
 * 走项目的 `openDialog()` 而不是 `ElMessageBox`：后者挂在 `body` 上、用的是 Element
 * 默认亮色变量，不在 `assets/elements/dialog.scss` 的主题覆盖范围内，深色主题下就是
 * 一块白底方块（还会缺遮罩与圆角）。
 *
 * 返回 `true` / `false`，不抛错——取消是正常路径，调用方不需要 `try/catch`。
 */
export async function confirmDialog(options: ConfirmDialogOptions) {
	const confirmed = await openDialog<boolean>({
		component: ConfirmDialog,
		title: options.title,
		// 一句说明不需要宽面板；点遮罩与 Esc 都按取消处理（默认行为）
		dialogProps: { width: '420px', class: 'confirm-dialog' },
		componentProps: {
			message: options.message,
			confirmText: options.confirmText,
			cancelText: options.cancelText,
			danger: options.danger,
		},
	}).catch(() => false);
	return confirmed === true;
}
