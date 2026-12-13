<template>
	<el-popover
		:visible="status.open"
		@update:visible="setOpen"
		placement="bottom-end"
		:width="236"
		trigger="click"
		popper-class="bangumi-scope-popper"
	>
		<template #reference>
			<button type="button" class="scope-trigger" aria-label="调整搜索范围" @keydown.esc="status.offOpen()">
				<span>搜索范围 {{ pages }} 页</span>
				<el-icon class="scope-caret"><CaretBottom /></el-icon>
			</button>
		</template>
		<div class="scope-panel" @keydown.esc="status.offOpen()">
			<p class="scope-title">每个关键词查询页数</p>
			<div class="scope-options">
				<button
					v-for="page in pageOptions"
					:key="page"
					type="button"
					class="scope-option"
					:class="{ 'is-active': page === pages }"
					:aria-pressed="page === pages"
					@click="pick(page)"
				>
					{{ page }}
				</button>
			</div>
			<div v-if="props.keywordOptions.length" class="scope-keywords">
				<p class="scope-subtitle">额外搜索的关键词</p>
				<label v-for="title in props.keywordOptions" :key="title" class="scope-check">
					<input v-model="memberKeywords" type="checkbox" :value="title" />
					<span>{{ title }}</span>
				</label>
				<p class="scope-hint">默认只用主系列的名字；续作换名、OVA 独立条目时勾上对应标题</p>
			</div>
			<div class="scope-custom">
				<p class="scope-subtitle">自定义关键词</p>
				<div class="custom-input">
					<input
						v-model="keywordDraft"
						type="text"
						:maxlength="BANGUMI_KEYWORD_MAX_LENGTH"
						placeholder="输入后回车添加"
						@keydown.enter.prevent="addKeyword"
					/>
					<button type="button" :disabled="!keywordDraft.trim()" @click="addKeyword">添加</button>
				</div>
				<ul v-if="customKeywords.length" class="custom-list">
					<li v-for="(keyword, index) in customKeywords" :key="keyword">
						<span>{{ keyword }}</span>
						<button type="button" :aria-label="`移除 ${keyword}`" @click="removeKeyword(index)">×</button>
					</li>
				</ul>
				<p class="scope-hint">每个关键词都会单独检索一轮（正片与剧场版标题不同时，各搜各的）</p>
			</div>
			<p class="scope-summary">{{ summary }}</p>
		</div>
	</el-popover>
</template>

<script setup lang="ts">
import { CaretBottom } from '@element-plus/icons-vue';
import { computed, ref } from 'vue';
import {
	BANGUMI_KEYWORD_MAX_LENGTH,
	BANGUMI_SEARCH_PAGE_SIZE,
	BANGUMI_SEARCH_PAGES_MAX,
	BANGUMI_SEARCH_PAGES_MIN,
	DEFAULT_BANGUMI_SEARCH_PAGES,
} from '~shared/bangumi-search';

/**
 * 搜索范围控件（每个关键词查几页）。
 *
 * 只做「一行小字 + 点开的浮层」：它是可选参数，不能常驻占位——
 * 一旦铺开就会挤压「补充说明」的输入框，或让结果区凭空多出一块。
 * 点数字立刻生效并收起，没有确认按钮；页数只作用于下一次匹配，所以不随请求禁用。
 */
const props = withDefaults(
	defineProps<{
		/** 上一次匹配取回的候选数：展示出来，用户才能确认调大页数是否生效 */
		candidateCount?: number;
		/** 正在检索：说明此时改的是下一次请求 */
		matching?: boolean;
		/** 可勾选的候选标题（合并成员 / 本地季标题）：用户逐个决定要不要纳入搜索 */
		keywordOptions?: string[];
	}>(),
	{
		candidateCount: 0,
		matching: false,
		keywordOptions: () => [],
	},
);

const pages = defineModel<number>({ default: DEFAULT_BANGUMI_SEARCH_PAGES });
/**
 * 额外纳入搜索的成员标题（多选）。
 *
 * 不是「全部纳入」的开关：成员之间差别很大，有的只是同名前缀（勾了纯浪费），
 * 有的确实是另一部作品（不勾就搜不到），只能逐个判断。
 */
const memberKeywords = defineModel<string[]>('memberKeywords', { default: () => [] });
/**
 * 用户手输的关键词（可多个）。
 *
 * 与勾选候选标题互补：正片和剧场版标题完全不一致时，勾哪个季标题都没用，
 * 只能把另一个名字输进来；服务端对每个关键词各检索一轮再合并候选池。
 */
const customKeywords = defineModel<string[]>('customKeywords', { default: () => [] });
/** 输入框草稿；只是一个字符串，不是开关状态 */
const keywordDraft = ref('');
/** 浮层开合：选中后立即收起，避免它悬在结果上挡住视线 */
const status = useVueStatusRef('open');

/** 弹层只回传布尔值，这里翻译成 on/off */
function setOpen(value: boolean) {
	if (value) {
		status.onOpen();
		return;
	}
	status.offOpen();
}

const pageOptions = Array.from(
	{ length: BANGUMI_SEARCH_PAGES_MAX - BANGUMI_SEARCH_PAGES_MIN + 1 },
	(_, index) => BANGUMI_SEARCH_PAGES_MIN + index,
);

/**
 * 说明文案。
 *
 * 匹配后换成「已取回多少条」：用户调大页数就是为了看到候选变多，
 * 只给静态提示无法判断改动是否生效；正在检索时明确「改动在重新匹配时生效」。
 */
const summary = computed(() => {
	const size = `每页 ${BANGUMI_SEARCH_PAGE_SIZE} 条`;
	const count = props.candidateCount;
	if (count) {
		return `已取回 ${count} 条候选；改动在重新匹配时生效`;
	}
	if (props.matching) {
		return `检索中；改动在重新匹配时生效`;
	}
	// 页数是「每个关键词」的：候选池 = 关键词数（系列标题/目录名/成员标题）× 这里说的条数
	return `${size}，每个关键词最多 ${BANGUMI_SEARCH_PAGE_SIZE * BANGUMI_SEARCH_PAGES_MAX} 条`;
});

function addKeyword() {
	const keyword = keywordDraft.value.trim();
	if (!keyword) {
		return;
	}
	if (!customKeywords.value.includes(keyword)) {
		customKeywords.value = [...customKeywords.value, keyword];
	}
	keywordDraft.value = '';
}

function removeKeyword(index: number) {
	customKeywords.value = customKeywords.value.filter((_, itemIndex) => itemIndex !== index);
}

function pick(page: number) {
	pages.value = page;
	status.offOpen();
}
</script>

<style scoped lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;
@use '@/scss/mixin/text.scss' as text;

/**
 * 触发入口。
 *
 * 12px、`l-6`：与「补充说明（可选）」同级，属于「扫一眼能看到、但不抢结果」的强度；
 * 放在同一行时只占一行文字宽度，不挤压输入框。
 */
.scope-trigger {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	padding: 0;
	border: 0;
	background: none;
	color: map.get(token.$theme, 'l-6');
	font-size: 0.75rem;
	line-height: 1.4;
	white-space: nowrap;
	cursor: pointer;
	transition: color 0.16s ease;

	.scope-caret {
		font-size: 0.8125rem;
	}

	&:hover,
	&:focus-visible {
		color: map.get(token.$theme, 'l-8');
		outline: none;
	}
}

.scope-title {
	margin: 0 0 8px;
	@include text.text(0.75rem, 1.5, map.get(token.$theme, 'l-7'));
}

.scope-options {
	display: flex;
	gap: 6px;
}

/**
 * 页数选项：等宽方块比单选组紧凑，选中态铺主题色。
 * 点一下立即生效并收起浮层，不需要额外的「确定」。
 */
.scope-option {
	flex: 1;
	height: 30px;
	border: 0;
	border-radius: 8px;
	background-color: rgba(255, 255, 255, 0.08);
	color: map.get(token.$theme, 'l-8');
	font-size: 0.8125rem;
	line-height: 1;
	cursor: pointer;
	transition:
		background-color 0.16s ease,
		color 0.16s ease;

	&:hover,
	&:focus-visible {
		background-color: rgba(255, 255, 255, 0.16);
		outline: none;
	}

	&.is-active {
		background-color: map.get(token.$theme, 'primary');
		color: map.get(token.$theme, 'l-9');
		font-weight: 600;
	}
}

.scope-summary {
	margin: 10px 0 0;
	@include text.text(0.6875rem, 1.5, map.get(token.$theme, 'l-5'));
}

/**
 * 额外关键词多选。
 *
 * 用原生 checkbox 而不是 `el-checkbox`：这里没有 indeterminate、也不需要聚合状态，
 * 原生控件能直接用 `accent-color` 取主题色，不会和浮层里那套 Element 变量打架。
 */
.scope-keywords {
	margin-top: 10px;
	padding-top: 10px;
	border-top: 1px solid map.get(token.$theme, 'l-3');
}

.scope-subtitle {
	margin: 0 0 6px;
	@include text.text(0.6875rem, 1.5, map.get(token.$theme, 'l-6'));
}

.scope-check {
	display: flex;
	align-items: flex-start;
	gap: 7px;
	padding: 2px 0;
	cursor: pointer;
	@include text.text(0.75rem, 1.4, map.get(token.$theme, 'l-8'));

	input {
		flex-shrink: 0;
		width: 13px;
		height: 13px;
		margin: 2px 0 0;
		accent-color: map.get(token.$theme, 'primary');
		cursor: pointer;
	}

	span {
		overflow-wrap: anywhere;
	}
}

.scope-hint {
	margin: 6px 0 0;
	@include text.text(0.6875rem, 1.4, map.get(token.$theme, 'l-5'));
}

/**
 * 自定义关键词：输入框与「添加」同排，已添加的词做成可移除的胶囊。
 *
 * 不加「确定」按钮：回车或点添加就入列，检索时一起发出去；重复词直接忽略，
 * 空串时按钮禁用，避免加进一个搜不到任何东西的空关键词。
 */
.scope-custom {
	margin-top: 10px;
	padding-top: 10px;
	border-top: 1px solid map.get(token.$theme, 'l-3');
}

.custom-input {
	display: flex;
	gap: 6px;

	input {
		flex: 1;
		min-width: 0;
		height: 28px;
		padding: 0 8px;
		border: 1px solid map.get(token.$theme, 'l-3');
		border-radius: 6px;
		background-color: rgba(255, 255, 255, 0.06);
		color: map.get(token.$theme, 'l-9');
		font-size: 0.75rem;
		outline: none;

		&:focus {
			border-color: map.get(token.$theme, 'primary');
		}

		&::placeholder {
			color: map.get(token.$theme, 'l-5');
		}
	}

	button {
		flex-shrink: 0;
		height: 28px;
		padding: 0 10px;
		border: 0;
		border-radius: 6px;
		background-color: rgba(255, 255, 255, 0.1);
		color: map.get(token.$theme, 'l-8');
		font-size: 0.75rem;
		cursor: pointer;

		&:disabled {
			opacity: 0.5;
			cursor: default;
		}
	}
}

.custom-list {
	display: flex;
	flex-wrap: wrap;
	gap: 6px;
	margin: 8px 0 0;
	padding: 0;
	list-style: none;

	li {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		max-width: 100%;
		padding: 2px 4px 2px 8px;
		border-radius: 4px;
		background-color: rgba(255, 255, 255, 0.08);
		color: map.get(token.$theme, 'l-8');
		font-size: 0.75rem;
		line-height: 1.5;

		span {
			overflow-wrap: anywhere;
		}

		button {
			flex-shrink: 0;
			width: 18px;
			height: 18px;
			padding: 0;
			border: 0;
			border-radius: 4px;
			background: none;
			color: map.get(token.$theme, 'l-6');
			font-size: 0.875rem;
			line-height: 1;
			cursor: pointer;

			&:hover {
				background-color: rgba(255, 255, 255, 0.12);
				color: map.get(token.$theme, 'l-9');
			}
		}
	}
}
</style>

<style lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;

/**
 * 浮层根节点由 Element 渲染，没有 scoped 属性，变量只能在这里覆盖。
 * 默认按亮色主题取白底，不换会在紫色对话框上弹出一个白块。
 */
body .el-popper.bangumi-scope-popper {
	--el-bg-color-overlay: #{map.get(token.$theme, 'd-5')};
	--el-popper-bg-color-light: #{map.get(token.$theme, 'd-5')};
	--el-border-color-light: #{map.get(token.$theme, 'l-3')};
	--el-popover-bg-color: #{map.get(token.$theme, 'd-5')};
	--el-popover-border-color: #{map.get(token.$theme, 'l-3')};
	--el-popover-border-radius: 10px;
	--el-popover-padding: 12px 14px;
	--el-box-shadow-light: 0 10px 26px rgba(0, 0, 0, 0.42);
}
</style>
