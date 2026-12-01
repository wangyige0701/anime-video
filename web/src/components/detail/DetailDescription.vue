<template>
	<div class="description">
		<!-- 编辑入口放在标题行，避免按钮跟随段落文本移动，长描述时也始终固定在标题旁 -->
		<div class="header">
			<span class="title">剧情简介</span>
			<!-- 进入编辑或保存中时隐藏入口，保存完成后再出现 -->
			<el-button
				v-if="!editing && !status.modifyDescription && pcOnly"
				class="edit"
				text
				size="small"
				title="编辑剧情简介"
				:disabled="props.disabled"
				@click="editDescription"
			>
				<el-icon size="inherit"><Edit /></el-icon>
			</el-button>
		</div>
		<!-- 没有简介时不留一块空白：标题与编辑入口还在，点编辑可以直接写 -->
		<div
			v-if="props.series.description || editing"
			ref="bodyRef"
			class="body"
			:class="{ collapsed: collapsed && !editing }"
		>
			<TextEditor
				ref="editorRef"
				v-model:editing="editing"
				:value="props.series.description"
				:loading="status.modifyDescription"
				:disabled="props.disabled || !pcOnly"
				:hide-edit-icon="editing || status.modifyDescription"
				@blur="endEditDescription"
			/>
		</div>
		<!-- 只在窄屏出现：手机上长简介会把剧集列表顶到两屏之外 -->
		<button v-if="needsToggle && !editing" type="button" class="toggle" @click="collapsed = !collapsed">
			{{ collapsed ? '展开全部' : '收起' }}
		</button>
	</div>
</template>

<script setup lang="ts">
import type { Series } from '@/data/series';
import { Edit } from '@element-plus/icons-vue';
import { usePcOnly } from '@/utils/device';

const props = defineProps<{
	series: Series;
	disabled: boolean;
}>();

const status = useVueStatusRef('modifyDescription');
/** 简介编辑同样是电脑上的操作，手机端只读 */
const pcOnly = usePcOnly();
/** 编辑器是否处于编辑态，由 TextEditor 的 v-model:editing 回传 */
const editing = ref(false);
/** 编辑器实例，仅用于从标题旁的按钮触发编辑 */
const editorRef = useTemplateRef('editorRef');

/**
 * 窄屏折叠。
 *
 * 简介常常有整屏长，展开着会把剧集列表顶到两屏之外。默认只露 6 行，
 * 给出「展开全部」；桌面样式不读 `collapsed`，因此不影响原有排版。
 *
 * 折叠高度按实际行高算，不写死 px：两段文字的行高来自 `TextEditor`，
 * 写死会在字号变化时露出半行。
 */
const bodyRef = useTemplateRef('bodyRef');
const collapsed = ref(false);
const needsToggle = ref(false);
const COLLAPSE_LINES = 6;

function measure() {
	const element = bodyRef.value;
	if (!element) {
		return;
	}
	/*
	 * 行高要问文本节点，不是外层 div。
	 *
	 * `.body` 只是包裹层，`line-height` 是 `normal`，`getComputedStyle` 拿到的是字符串
	 * 「normal」，`parseFloat` 得到 NaN、退回 22px 的猜测值。实际行高 27px 时，
	 * 6 行的高度按 22×6=132 裁，正好切在第六行中间——截断处露出半行字。
	 */
	/*
	 * 行高不能读 `getComputedStyle`：这里的 `line-height` 是 `normal`，返回的是字符串
	 * 「normal」，只能靠字号去猜，猜大猜小都会让最后一行被切掉半行。
	 * 用文本的行框直接量：`getClientRects()` 一行一个矩形，相邻两行的顶边差就是真实行高。
	 */
	const text = element.querySelector('.content') ?? element;
	const lineHeight = measureLineHeight(text);
	if (lineHeight <= 0) {
		return;
	}
	// 向下取整到整行：`27.17 × 6 = 163.02` 取 163 仍会差出半个像素，floor 后一定不切字
	const limit = Math.floor(lineHeight) * COLLAPSE_LINES;
	element.style.setProperty('--collapse-height', `${limit}px`);
	needsToggle.value = element.scrollHeight > limit + 2;
	if (needsToggle.value) {
		collapsed.value = true;
	}
}

/** 实测单行高度：优先用相邻行矩形差，单行时退化为矩形高度 */
function measureLineHeight(target: Element) {
	const range = document.createRange();
	range.selectNodeContents(target);
	const rects = Array.from(range.getClientRects()).filter((rect) => rect.height > 0);
	range.detach?.();
	if (rects.length >= 2) {
		return rects[1]!.top - rects[0]!.top;
	}
	return rects[0]?.height ?? 0;
}

onMounted(() => {
	void nextTick(measure);
});

// 切换系列后描述变了，重新判断是否值得折叠（先展开再量自然高度）
watch(
	() => props.series.description,
	() => {
		collapsed.value = false;
		void nextTick(measure);
	},
);

function editDescription() {
	if (editing.value) {
		return;
	}
	void editorRef.value?.edit();
}

/**
 * 提交描述。
 *
 * 空描述是合法状态（表示清空），不做非空拦截；去掉首尾空白后交给数据层，
 * 失败回滚由 `updateDescription()` 统一处理。
 */
async function endEditDescription(value: string) {
	status.onModifyDescription();
	await props.series.updateDescription(value.trim());
	status.offModifyDescription();
}
</script>

<style scoped lang="scss">
@use '@/scss/mixin/device.scss' as device;
@use 'sass:map';
@use '@/scss/token.scss' as token;

.description {
	display: flex;
	flex-direction: column;
	gap: 6px;
	color: map.get(token.$theme, 'l-9');
	.header {
		display: flex;
		flex-direction: row;
		flex-wrap: nowrap;
		align-items: center;
		gap: 4px;
	}
	.title {
		color: map.get(token.$theme, 'l-8');
		font-size: 0.75rem;
	}
	.edit {
		height: auto;
		padding: 2px;
		color: map.get(token.$theme, 'l-7');
		background-color: transparent;
		&:hover {
			color: map.get(token.$theme, 'l-9');
			background-color: transparent;
		}
	}

	.body {
		position: relative;
	}

	/**
	 * 展开/收起。
	 *
	 * 默认隐藏，只有窄屏的媒体查询把它放出来——桌面描述区本来就有足够高度，
	 * 加个按钮反而多一次点击。
	 */
	.toggle {
		display: none;
		align-self: flex-start;
		padding: 4px 0;
		border: 0;
		background: transparent;
		color: map.get(token.$theme, 'l-7');
		font-family: inherit;
		font-size: 0.75rem;
		line-height: 1;
		cursor: pointer;

		&:active {
			color: map.get(token.$theme, 'l-9');
		}
	}

	@include device.mobile {
		.toggle {
			display: inline-flex;
		}

		.body.collapsed {
			max-height: var(--collapse-height, 8.4em);
			overflow: hidden;
		}
	}
}
</style>
