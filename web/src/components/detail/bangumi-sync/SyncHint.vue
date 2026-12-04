<template>
	<div class="sync-hint" :class="{ 'is-expanded': expanded }">
		<div class="hint-head">
			<!-- 收起态只占一行：默认不该为了一个可选项挤压匹配结果的展示高度 -->
			<el-button v-if="!expanded" class="hint-toggle" text size="small" @click="expanded = true">
				<el-icon><EditPen /></el-icon>
				补充说明{{ text ? '（已填写）' : '（可选）' }}
			</el-button>
			<template v-else>
				<span class="hint-title">补充说明</span>
				<span class="hint-tip">{{ props.tip }}</span>
				<el-button class="hint-collapse" text size="small" @click="expanded = false">收起</el-button>
			</template>
		</div>
		<el-input
			v-if="expanded"
			v-model="text"
			class="el-input--panel"
			type="textarea"
			:autosize="{ minRows: 1, maxRows: 4 }"
			:maxlength="HINT_MAX_LENGTH"
			:placeholder="props.placeholder"
			:disabled="props.disabled"
		/>
		<p v-if="expanded" class="hint-limit">
			说明会让模型整段重算，同一系列 {{ HINT_WINDOW_MINUTES }} 分钟内最多 {{ HINT_MAX_ATTEMPTS }} 次
		</p>
	</div>
</template>

<script setup lang="ts">
import { HINT_MAX_ATTEMPTS, HINT_MAX_LENGTH, HINT_WINDOW_MS } from '~shared/bangumi-hint';
import { EditPen } from '@element-plus/icons-vue';

/**
 * 补充说明输入框：AI 只看一次输入、没有上下文，想纠正方向只能把说明一起带过去重算。
 *
 * **默认收起**。说明是可选动作，展开着会让「季与条目」「逐集标题」这些真正要看的结果
 * 一直往下挤；收起态只留一行文字链接，不占结果区的视线。也不做成弹窗——用户需要边看
 * 现有结果边写，遮住结果的输入框等于让他背下来再写。
 *
 * 两个步骤共用同一个组件、同一套样式，差异只有提示语与占位示例——
 * 匹配阶段纠的是「季 → 条目」，对齐阶段纠的是「文件 → 官方集」，说明的内容完全不同，
 * 但两处各写一份 textarea 只会让两边的长度限制和禁用态慢慢漂移。
 */
const props = defineProps<{
	/** 说明这次补充能改什么，例如「补充后点重新匹配」 */
	tip: string;
	/** 举例比解释更有效，让用户知道该写什么 */
	placeholder: string;
	disabled?: boolean;
}>();

const text = defineModel<string>({ default: '' });
/** 展开状态是纯 UI 细节，不向上抛：外层只关心说明写没写 */
const expanded = ref(false);

/** 次数上限来自共享常量，这里按分钟展示，改窗口时文案不会跟着过期 */
const HINT_WINDOW_MINUTES = Math.round(HINT_WINDOW_MS / 60000);
</script>

<style scoped lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;
@use '@/scss/mixin/text.scss' as text;

.sync-hint {
	margin-bottom: 8px;

	&.is-expanded {
		margin-bottom: 12px;
	}
}

.hint-head {
	display: flex;
	align-items: center;
	gap: 8px;
	min-height: 20px;
}

/**
 * 收起态的触发器。
 *
 * 不用默认按钮外观：这里要的是一行低调的文字链接，
 * 带边框或底色的按钮会和旁边的结果标题抢视觉重心。
 */
.hint-toggle {
	margin: 0;
	padding: 0;
	height: auto;
	color: map.get(token.$theme, 'l-7');
	font-size: 0.75rem;
	font-weight: 400;

	.el-icon {
		margin-right: 4px;
		font-size: 0.8125rem;
	}

	&:hover,
	&:focus-visible {
		color: map.get(token.$theme, 'l-9');
		background-color: transparent;
	}
}

.hint-title {
	flex-shrink: 0;
	@include text.text(0.8125rem, 1.5, map.get(token.$theme, 'l-8'));
}

.hint-tip {
	@include text.text(0.75rem, 1.5, map.get(token.$theme, 'l-6'));
}

.hint-collapse {
	margin-left: auto;
	padding: 0;
	height: auto;
	color: map.get(token.$theme, 'l-6');
	font-size: 0.75rem;
	font-weight: 400;

	&:hover,
	&:focus-visible {
		color: map.get(token.$theme, 'l-9');
		background-color: transparent;
	}
}

.hint-limit {
	margin: 6px 0 0;
	@include text.text(0.6875rem, 1.5, map.get(token.$theme, 'l-5'));
}
</style>
