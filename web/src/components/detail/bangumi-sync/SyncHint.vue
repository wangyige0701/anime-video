<template>
	<div class="sync-hint" :class="{ 'is-expanded': status.expanded }">
		<div class="hint-head">
			<!--
				收起态只占一行：默认不该为了一个可选项挤压匹配结果的展示高度。

				用原生按钮而不是 el-button：同一行右侧的「搜索范围」是无内边距的文字入口，
				Element 的 text 按钮带 11px 内边距、主色文字和 hover 底色，展开态点击时还会
				留下焦点描边，两者并排一眼就能看出不是一类控件。这里按同一套强度手写。
			-->
			<button v-if="!status.expanded" type="button" class="hint-toggle" @click="status.onExpanded()">
				<el-icon class="hint-icon"><EditPen /></el-icon>
				补充说明{{ text ? '（已填写）' : '（可选）' }}
			</button>
			<template v-else>
				<span class="hint-title">补充说明</span>
				<el-tooltip :content="props.tip" placement="top" :show-after="300" :hide-after="0" :enterable="false">
					<el-icon class="hint-help" aria-label="补充说明提示"><QuestionFilled /></el-icon>
				</el-tooltip>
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
import { EditPen, QuestionFilled } from '@element-plus/icons-vue';

/**
 * 补充说明输入框：AI 只看一次输入、没有上下文，想纠正方向只能把说明一起带过去重算。
 *
 * 有本地保存的说明时默认展开，其余情况收起成一行文字链接；收起态不占结果区高度，也不做成弹窗——
 * 用户需要边看现有结果边写，遮住结果的输入框等于让他背下来再写。
 * 提示文案不直接铺在标题行（长句在窄列里会把标题与附加设置挤散），改用问号图标悬浮展示。
 *
 * 两个步骤共用同一个组件、同一套样式，差异只有提示语与占位示例——
 * 匹配阶段纠的是「季 → 条目」，对齐阶段纠的是「文件 → 官方集」，说明的内容完全不同，
 * 但两处各写一份 textarea 只会让两边的长度限制和禁用态慢慢漂移。
 */
const props = defineProps<{
	/** 说明这次补充能改什么，例如「补充后点重新匹配」；悬停问号图标时展示 */
	tip: string;
	/** 举例比解释更有效，让用户知道该写什么 */
	placeholder: string;
	disabled?: boolean;
}>();

const text = defineModel<string>({ default: '' });
/** 展开状态是纯 UI 细节，不向上抛：外层只关心说明写没写 */
const status = useVueStatusRef('expanded');

// 本地恢复出已保存的说明（或外部回填）时默认展开；用户手动收起后 text 不变，不会被再拉起
watch(
	text,
	(value) => {
		if (value) {
			status.onExpanded();
		}
	},
	{ immediate: true },
);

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

/**
 * 收起态的「补充说明」入口。
 *
 * 强度与右侧「搜索范围」同一档：12px、`l-6`，无内边距、无底色，悬停与键盘聚焦时
 * 只提亮文字。写成按钮而不是纯文本是因为它要可聚焦、可按 Enter 展开。
 */
.hint-toggle {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	padding: 0;
	border: 0;
	background: none;
	color: map.get(token.$theme, 'l-6');
	font-size: 0.75rem;
	line-height: 1.4;
	cursor: pointer;
	transition: color 0.16s ease;

	.hint-icon {
		font-size: 0.8125rem;
	}

	&:hover,
	&:focus-visible {
		color: map.get(token.$theme, 'l-8');
		outline: none;
	}
}

.hint-title {
	color: map.get(token.$theme, 'l-8');
	font-size: 0.75rem;
	font-weight: 600;
}

.hint-help {
	margin-left: -4px;
	color: map.get(token.$theme, 'l-5');
	font-size: 0.875rem;
	cursor: help;
	transition: color 0.16s ease;

	&:hover {
		color: map.get(token.$theme, 'l-8');
	}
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
