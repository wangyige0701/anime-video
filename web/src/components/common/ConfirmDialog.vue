<template>
	<p class="confirm-text">{{ props.message }}</p>
</template>

<script setup lang="ts">
import type { DialogManager } from '@/utils/dialog';

/**
 * 通用确认弹窗的内容部分（与 `openDialog()` 配套）。
 *
 * 只做一件事：渲染一句说明，并把「取消 / 确认」两个按钮交给对话框的页脚。
 * 按钮在 `setup` 里就声明好——内容组件一挂载就该有可点的按钮，等到 `onMounted`
 * 会出现一帧没有页脚的弹窗。
 *
 * 不要用 `ElMessageBox` 替代它：那套弹窗挂在 `body` 上，样式来自 Element 的默认亮色变量，
 * 不在 `assets/elements/dialog.scss` 的覆盖范围内，深色主题下会变成一块白底方块。
 */
const props = defineProps<{
	/** 由 `openDialog()` 注入的控制器 */
	dialog: DialogManager<boolean>;
	/** 说明文字；一句话说清「点了会发生什么」 */
	message: string;
	/** 确认按钮文案，默认「确定」 */
	confirmText?: string;
	/** 取消按钮文案，默认「取消」 */
	cancelText?: string;
	/** 危险操作（撤销、删除）用，确认按钮走 danger 色 */
	danger?: boolean;
}>();

props.dialog.setButtons([
	{ key: 'cancel', content: props.cancelText ?? '取消', onClick: () => props.dialog.cancel() },
	{
		key: 'confirm',
		content: props.confirmText ?? '确定',
		type: props.danger ? 'danger' : 'primary',
		onClick: () => props.dialog.confirm(true),
	},
]);
</script>

<style scoped lang="scss">
@use '@/scss/token.scss' as token;
@use '@/scss/mixin/text.scss' as text;
@use 'sass:map';

.confirm-text {
	margin: 0;

	@include text.text(0.875rem, 1.65, map.get(token.$theme, 'l-8'));
	overflow-wrap: anywhere;
}
</style>
