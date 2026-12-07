<template>
	<div class="steps">
		<template v-for="(label, index) in props.steps" :key="label">
			<span class="step" :class="{ active: props.started && index === props.step, done: index < props.step }">
				<span class="step-index">
					<el-icon v-if="index < props.step"><Check /></el-icon>
					<template v-else>{{ index + 1 }}</template>
				</span>
				{{ label }}
			</span>
			<el-icon v-if="index < props.steps.length - 1" class="step-arrow"><Right /></el-icon>
		</template>
	</div>
</template>

<script setup lang="ts">
import { Check, Right } from '@element-plus/icons-vue';

/**
 * 多步流程的步骤条。
 *
 * 自己拼而不用 `el-steps` 的 simple 模式：后者把箭头画成两根 1px 斜线
 * （`::before` / `::after`），和图标体系不搭、缩放后还发毛。
 *
 * 同步对话框（`detail/bangumi-sync/SyncDialog.vue`）与新建抽屉（`library/CreateEntryDrawer.vue`）
 * 共用这一份：两处的状态语义（当前 / 已完成）一致，分别维护迟早会走形。
 */
const props = defineProps<{
	/** 步骤文案，顺序即展示顺序 */
	steps: string[];
	/** 当前步骤下标（0 起） */
	step: number;
	/**
	 * 流程是否已经开始。
	 *
	 * 同步对话框在未点「开始」时索引是 0 但没有任何步骤处于激活态，
	 * 用一个「第一个看起来就高亮」的步骤条会误导用户以为已经在跑了。
	 */
	started?: boolean;
}>();
</script>

<style scoped lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;
@use '@/scss/mixin/text.scss' as text;

.steps {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 12px;
	padding: 10px 14px;
	border-radius: 10px;
	background-color: map.get(token.$theme, 'd-4');
}

.step {
	display: inline-flex;
	align-items: center;
	gap: 8px;
	@include text.text(0.875rem, 1.5, map.get(token.$theme, 'l-6'));
}

.step-index {
	display: inline-flex;
	flex-shrink: 0;
	align-items: center;
	justify-content: center;
	width: 18px;
	height: 18px;
	border-radius: 50%;
	box-shadow: inset 0 0 0 1px map.get(token.$theme, 'l-4');
	@include text.text(0.6875rem, 1);
}

.step.active {
	color: map.get(token.$theme, 'l-9');
	font-weight: 600;

	.step-index {
		box-shadow: inset 0 0 0 1.5px map.get(token.$theme, 'primary');
		color: map.get(token.$theme, 'primary');
	}
}

.step.done {
	color: map.get(token.$theme, 'l-7');

	.step-index {
		box-shadow: none;
		background-color: map.get(token.$theme, 'l-4');
		color: map.get(token.$theme, 'd-5');
	}
}

.step-arrow {
	flex-shrink: 0;
	font-size: 1rem;
	color: map.get(token.$theme, 'l-6');
}
</style>
