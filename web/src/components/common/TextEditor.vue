<template>
	<div class="editor">
		<span
			ref="editor"
			class="content"
			:contenteditable="props.editable && status.editor && !props.disabled && !props.loading"
			:data-loading="props.loading"
			@blur="onBlur"
			@keydown="onKeydown"
			@paste.prevent="paster"
		>
			{{ props.value || '' }}
		</span>

		<div v-if="props.loading" class="loading">
			<el-icon class="is-loading">
				<Loading />
			</el-icon>
		</div>

		<el-button v-if="showIcon" class="edit icon" @click.stop="onEdit">
			<el-icon size="inherit">
				<Edit />
			</el-icon>
		</el-button>
	</div>
</template>

<script setup lang="ts">
import { Edit, Loading } from '@element-plus/icons-vue';

const props = withDefaults(
	defineProps<{
		loading?: boolean;
		disabled?: boolean;
		editable?: boolean;
		value?: string;
		/**
		 * 是否显示内置编辑图标。
		 *
		 * 默认隐藏：多数场景由外层提供更合适的编辑入口（如标题旁的按钮），
		 * 需要内联编辑时才显式开启。
		 */
		showEditIcon?: boolean;
		/**
		 * 是否强制隐藏编辑图标。
		 *
		 * 用于「进入编辑后入口应消失」的场景：外层通常把编辑态绑到该属性，
		 * 编辑开始时图标隐藏，失焦保存完成后恢复。
		 */
		hideEditIcon?: boolean;
	}>(),
	{
		loading: false,
		disabled: false,
		editable: true,
		showEditIcon: false,
		hideEditIcon: false,
	},
);
const emit = defineEmits<{
	(e: 'change', value: string): void;
	(e: 'blur', value: string): void;
}>();

/**
 * 编辑态双向绑定。
 *
 * 内部仍以 `status.editor` 为准，通过 watch 同步给父组件，
 * 让外部入口（例如「剧情简介」标题旁的按钮）能跟随编辑状态显示或隐藏。
 */
const editing = defineModel<boolean>('editing', { default: false });

let descriptionText: Text | null = null;
let text = '';
const editor = useTemplateRef('editor');
const status = useVueStatusRef('editor');

/** 图标是否可见：显式开启、未被强制隐藏、且不处于编辑/加载/禁用态 */
const showIcon = computed(() => {
	return (
		props.showEditIcon &&
		!props.hideEditIcon &&
		props.editable &&
		!status.editor &&
		!props.disabled &&
		!props.loading
	);
});

watch(
	() => status.editor,
	(value) => {
		editing.value = value;
	},
);

/**
 * 编辑态阻止键盘事件继续向外冒泡。
 *
 * 季标题位于 `el-collapse` 的头部，Element Plus 把空格 / 回车当作展开折叠的快捷键。
 * 焦点在 contenteditable 里按空格时，事件一路冒到头部，结果一个字没输进去、
 * 面板先合上了。只拦编辑态：非编辑态仍是普通文本，头部该收到的快捷键照旧。
 */
function onKeydown(event: KeyboardEvent) {
	if (status.editor) {
		event.stopPropagation();
	}
}

function paster(e: ClipboardEvent) {
	const text = e.clipboardData?.getData?.('text/plain');
	if (text) {
		const selection = window.getSelection();
		if (!selection?.rangeCount) {
			return;
		}
		const range = selection.getRangeAt(0);
		range.deleteContents();
		descriptionText = document.createTextNode(text);
		range.insertNode(descriptionText);
		range.collapse(false);
		selection.removeAllRanges();
		selection.addRange(range);
	}
}

async function onEdit() {
	if (props.loading || props.disabled) {
		return;
	}
	text = props.value || '';
	status.onEditor();
	await nextTick();
	focusEditor();
}

function onBlur() {
	const content = editor.value?.textContent || '';
	if (text !== content) {
		emit('blur', content);
	}
	status.offEditor();
	if (descriptionText) {
		descriptionText.remove();
		descriptionText = null;
	}
}

function focusEditor() {
	if (editor.value) {
		const el = editor.value;
		el.focus();

		const range = document.createRange();
		range.selectNodeContents(el);
		range.collapse(false);

		const selection = window.getSelection();
		if (selection) {
			selection.removeAllRanges();
			selection.addRange(range);
		}
	}
}

defineExpose({
	edit: onEdit,
});
</script>

<style scoped lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;

.editor {
	--inner-padding: 5px;
	font-size: inherit;
	color: inherit;
	border-radius: token.$radius-ex-sm;
	border: 1px solid var(--editor-border-color, transparent);
	padding-left: 5px;
	transition: border-color 0.2s ease;
	position: relative;
	&:has(.content[contenteditable='true'], .content[data-modify='true']) {
		--editor-border-color: #{map.get(token.$theme, 'l-8')};
		padding: 0;
	}
}

.content {
	padding: 0;
	outline: none;
	border: none;
	white-space: pre-wrap;
	&[contenteditable='true'],
	&[data-modify='true'],
	&[data-loading='true'] {
		display: inline-block;
		width: 100%;
		padding: var(--inner-padding);
	}
}

.edit {
	height: auto;
	display: inline-flex;
	padding: 2px;
	margin-left: 5px;
	color: inherit;
}

.loading {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	position: absolute;
	inset: 0;
	background-color: map.get(token.$theme, 'loading-bg');
	border-radius: token.$radius-ex-sm;
	font-size: 1.3rem;
	color: map.get(token.$theme, 'l-9');
}
</style>
