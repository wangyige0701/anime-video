<template>
	<div class="sync-hint" :class="{ 'is-expanded': status.expanded }">
		<div class="hint-head">
			<!-- 收起态只占一行：默认不该为了一个可选项挤压匹配结果的展示高度 -->
			<el-button v-if="!status.expanded" class="hint-toggle" text size="small" @click="status.onExpanded()">
				<el-icon><EditPen /></el-icon>
				补充说明{{ text ? '（已填写）' : '（可选）' }}
			</el-button>
			<template v-else>
				<span class="hint-title">补充说明</span>
				<span class="hint-tip">{{ props.tip }}</span>
			</template>
			<!-- 附加设置（如搜索范围）：始终在同一行，靠弹出层展开，不占输入框的宽度 -->
			<div v-if="$slots.extra" class="hint-extra">
				<slot name="extra"></slot>
			</div>
		</div>
		<el-input
			v-if="status.expanded"
			v-model="text"
			class="el-input--panel"
			type="textarea"
			:autosize="{ minRows: 1, maxRows: 4 }"
			:maxlength="HINT_MAX_LENGTH"
			:placeholder="props.placeholder"
			:disabled="props.disabled"
		/>
		<!-- 「收起」放在输入框下方：留在头部会挤到触发器左边，展开前后位置不一致 -->
		<div v-if="status.expanded" class="hint-foot">
			<p class="hint-limit">
				说明会让模型整段重算，同一系列 {{ HINT_WINDOW_MINUTES }} 分钟内最多 {{ HINT_MAX_ATTEMPTS }} 次
			</p>
			<el-button class="hint-collapse" text size="small" @click="status.offExpanded()">收起</el-button>
		</div>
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
const status = useVueStatusRef('expanded');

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
	// 收起态是 24px 高的按钮，展开态是文本：统一高度，附加设置才不会上下跳
	min-height: 24px;
}

/* 附加设置靠右：与左侧「补充说明」同处一行，两者之间留白自动撑开 */
.hint-extra {
	display: flex;
	align-items: center;
	margin-left: auto;
}

.hint-foot {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	margin-top: 6px;
}

.hint-collapse {
	flex: none;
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
	margin: 0;
	@include text.text(0.6875rem, 1.5, map.get(token.$theme, 'l-5'));
}
</style>
