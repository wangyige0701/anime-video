<template>
	<div class="sync-dialog">
		<div class="steps">
			<span class="step" :class="{ active: started && step === 0, done: step > 0 }">
				<span class="step-index">
					<el-icon v-if="step > 0"><Check /></el-icon>
					<template v-else>1</template>
				</span>
				匹配季与条目
			</span>
			<el-icon class="step-arrow"><Right /></el-icon>
			<span class="step" :class="{ active: started && step === 1 }">
				<span class="step-index">2</span>
				确认变更
			</span>
		</div>

		<div v-if="step === 0" class="scope-row">
			<el-popover
				v-model:visible="scopeOpen"
				placement="bottom-end"
				:width="236"
				trigger="click"
				popper-class="bangumi-scope-popper"
			>
				<template #reference>
					<button
						type="button"
						class="scope-trigger"
						aria-label="调整搜索范围"
						@keydown.esc="scopeOpen = false"
					>
						<span>搜索范围 {{ searchPages }} 页</span>
						<el-icon><CaretBottom /></el-icon>
					</button>
				</template>
				<div class="scope-panel" @keydown.esc="scopeOpen = false">
					<p class="scope-title">每个关键词查询页数</p>
					<div class="scope-options">
						<button
							v-for="page in pageOptions"
							:key="page"
							type="button"
							class="scope-option"
							:class="{ 'is-active': page === searchPages }"
							@click="pickPages(page)"
						>
							{{ page }}
						</button>
					</div>
					<p class="scope-summary">{{ scopeSummary }}</p>
				</div>
			</el-popover>
		</div>

		<div v-loading="busy" class="body">
			<el-scrollbar max-height="calc(80vh - 150px)">
				<div v-if="!started" class="intro">
					<p class="intro-title">
						将检索 Bangumi 上与「{{ props.snapshot.series.title || '当前系列' }}」对应的条目
					</p>
					<ul class="intro-list">
						<li>
							本地共 {{ props.snapshot.seasons.length }} 个季<template v-if="props.mergedTitles.length">
								，含合并系列 {{ props.mergedTitles.join('、') }}
							</template>
						</li>
						<li>先搜索候选条目并按季给出建议，你可以逐个调整</li>
						<li>检索与预览都不会改动数据，只有点「应用」才会写入</li>
					</ul>
				</div>
				<MatchStep
					v-else-if="step === 0"
					v-model:hint="matchHint"
					:seasons="seasons"
					:candidates="candidates"
					:notes="matchNotes"
					:matching="status.matching"
					@update-subjects="setSubjectIds"
				/>
				<PreviewStep
					v-else-if="preview && diff"
					v-model:hint="alignHint"
					:fields="seriesFields"
					:preview="preview"
					:diff="diff"
					:snapshot="props.snapshot"
					:selection="selection"
					:summary-text="summaryText"
					:previewing="status.previewing"
					@update-series="setSeriesField"
					@update-season-title="setSeasonTitle"
					@update-season-order="setSeasonOrder"
					@update-episode="setEpisodeTitle"
					@select-all="setAllEpisodes"
				/>
			</el-scrollbar>
		</div>
	</div>
</template>

<script setup lang="ts">
import type { BangumiCurrentSnapshot } from '@/utils/bangumiSync';
import type { DialogManager } from '@/utils/dialog';
import type { BangumiFooterKey } from '@/utils/bangumiSync';
import { CaretBottom, Check, Right } from '@element-plus/icons-vue';
import { BANGUMI_SEARCH_PAGE_SIZE, BANGUMI_SEARCH_PAGES_MAX, BANGUMI_SEARCH_PAGES_MIN } from '~shared/bangumi-search';
import MatchStep from './MatchStep.vue';
import PreviewStep from './PreviewStep.vue';
import { useBangumiSync } from './useBangumiSync';

/**
 * 同步对话框的内容：步骤条、两步面板与页脚按钮。
 *
 * 页面不写在这里——匹配与预览各是一个组件，流程与派生状态在 `useBangumiSync`。
 * 这里只做三件事：把状态接到子组件、按步骤改写页脚按钮、请求进行中禁止关闭。
 *
 * `seriesId` 与 `snapshot` 由调用方传入：对话框挂在独立的应用里，拿不到详情页的 provide。
 */
const props = withDefaults(
	defineProps<{
		seriesId: string;
		snapshot: BangumiCurrentSnapshot;
		dialog: DialogManager<number>;
		/** 被合并系列的标题，说明页用它讲清检索范围 */
		mergedTitles?: string[];
	}>(),
	{
		mergedTitles: () => [],
	},
);

const {
	status,
	started,
	step,
	busy,
	seasons,
	matchHint,
	alignHint,
	candidates,
	matchNotes,
	match,
	searchPages,
	preview,
	diff,
	selection,
	seriesFields,
	summaryText,
	start,
	loadMatch,
	setSubjectIds,
	toMatchStep,
	loadPreview,
	submit,
	setSeriesField,
	setSeasonTitle,
	setSeasonOrder,
	setEpisodeTitle,
	setAllEpisodes,
	footer,
} = useBangumiSync(props);

/** 页数选项：边界来自共享常量，前端不再写一套数字 */
const pageOptions = Array.from(
	{ length: BANGUMI_SEARCH_PAGES_MAX - BANGUMI_SEARCH_PAGES_MIN + 1 },
	(_, index) => BANGUMI_SEARCH_PAGES_MIN + index,
);

/** 面板开合：选中页数后立即收起，避免它悬在结果上挡住视线 */
const scopeOpen = ref(false);

/**
 * 搜索范围的说明。
 *
 * 匹配完成后换成「已取回多少条」：用户调大页数就是为了看到候选变多，
 * 只给静态提示的话，无法判断这次改动到底生效了没有。
 */
const scopeSummary = computed(() => {
	const size = `每页 ${BANGUMI_SEARCH_PAGE_SIZE} 条`;
	const count = match.value?.candidates.length;
	if (count) {
		return `${size}，本次已取回 ${count} 条候选；改动在重新匹配时生效`;
	}
	if (status.matching) {
		return `${size}，检索中；改动在重新匹配时生效`;
	}
	return `${size}，最多 ${BANGUMI_SEARCH_PAGE_SIZE * BANGUMI_SEARCH_PAGES_MAX} 条候选`;
});

function pickPages(page: number) {
	searchPages.value = page;
	scopeOpen.value = false;
}

/** 页脚按钮的行为：按钮集合由 `describeSyncFooter()` 决定，这里只按 key 接线 */
const actions: Record<BangumiFooterKey, () => void> = {
	cancel: () => props.dialog.cancel(),
	start: () => void start(),
	rematch: () => void loadMatch(),
	back: toMatchStep,
	realign: () => void loadPreview(),
	preview: () => void loadPreview(),
	apply: () => void apply(),
};

async function apply() {
	const total = await submit();
	if (total) {
		props.dialog.confirm(total);
	}
}

watchEffect(() => {
	props.dialog.setButtons(footer.value.map((button) => ({ ...button, onClick: actions[button.key] })));
});

// 请求进行中只允许通过「取消」离开：结果要写回这个视图，关掉就再也看不到了
watchEffect(() => {
	if (busy.value) {
		props.dialog.unclosable();
	} else {
		props.dialog.closable();
	}
});
</script>

<style scoped lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;
@use '@/scss/mixin/text.scss' as text;

/**
 * 步骤条自己拼，不用 el-steps 的 simple 模式：
 * 它把箭头画成两根 1px 斜线（`::before`/`::after`），和图标体系不搭、缩放后还发毛。
 */
.steps {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 12px;
	margin-bottom: 14px;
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

/**
 * 搜索范围入口。
 *
 * 只保留右对齐的一行小字：它是一次性的可选参数，不该在步骤条下面占一整行，
 * 和「匹配季与条目」抢视线。点开才显示页数选项，选完立即收起。
 */
.scope-row {
	display: flex;
	justify-content: flex-end;
	margin: -2px 0 8px;
}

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
	cursor: pointer;
	transition: color 0.16s ease;

	.el-icon {
		font-size: 0.8125rem;
	}

	&:hover,
	&:focus-visible {
		color: map.get(token.$theme, 'l-8');
		outline: none;
	}
}

.body {
	min-height: 120px;
}

/**
 * 开始前的说明页。
 *
 * 检索会请求 Bangumi 并可能调用模型，不能在打开面板时就发生，
 * 所以这里先把「要检索什么、会动哪些数据」讲清楚。
 */
.intro {
	padding: 16px;
	border-radius: 10px;
	background-color: map.get(token.$theme, 'd-4');
}

.intro-title {
	margin: 0 0 10px;
	font-weight: 600;
	@include text.text(0.9375rem, 1.5, map.get(token.$theme, 'l-9'));
}

.intro-list {
	display: flex;
	flex-direction: column;
	gap: 4px;
	margin: 0;
	padding-left: 18px;
	@include text.text(0.8125rem, 1.6, map.get(token.$theme, 'l-7'));
}
</style>

<style lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;
@use '@/scss/mixin/text.scss' as text;

/**
 * 搜索范围弹层。
 *
 * 挂在 body 上，scoped 样式命中不到。Element 的 popover 默认按亮色主题取浮层底色
 * （`--el-bg-color-overlay` 为白），这里换成与对话框一致的深色，并沿用同一套描边。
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

	.scope-title {
		margin: 0 0 8px;
		@include text.text(0.75rem, 1.5, map.get(token.$theme, 'l-7'));
	}

	.scope-options {
		display: flex;
		gap: 6px;
	}

	/**
	 * 页数选项：五个等宽方块比单选组更紧凑，选中态直接铺主题色。
	 * 点一下立即生效并收起面板，不需要额外的「确定」。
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
}
</style>
