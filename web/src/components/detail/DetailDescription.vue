<template>
	<div class="description">
		<!-- 编辑入口放在标题行，避免按钮跟随段落文本移动，长描述时也始终固定在标题旁 -->
		<div class="header">
			<span class="title">剧情简介</span>
			<!-- 进入编辑或保存中时隐藏入口，保存完成后再出现 -->
			<el-button
				v-if="!editing && !status.modifyDescription"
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
				:disabled="props.disabled"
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

const props = defineProps<{
	series: Series;
	disabled: boolean;
}>();

const status = useVueStatusRef('modifyDescription');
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
	const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight) || 22;
	const limit = Math.round(lineHeight * COLLAPSE_LINES);
	element.style.setProperty('--collapse-height', `${limit}px`);
	needsToggle.value = element.scrollHeight > limit + 4;
	if (needsToggle.value) {
		collapsed.value = true;
	}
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
			// 最后一行渐隐，明确「下面还有」；直接硬切会被当成描述到这就结束了
			mask-image: linear-gradient(180deg, #000 78%, transparent);
		}
	}
}
</style>
