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

		<div v-if="step === 0" class="scope">
			<span class="scope-label">搜索范围</span>
			<el-select v-model="searchPages" class="scope-select" popper-class="bangumi-popper">
				<el-option v-for="page in pageOptions" :key="page" :value="page" :label="`${page} 页`" />
			</el-select>
			<span class="scope-tip">{{ scopeTip }}</span>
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
import { Check, Right } from '@element-plus/icons-vue';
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

/**
 * 搜索范围的说明。
 *
 * 匹配完成后换成「已取回多少条」：用户调大页数就是为了看到候选变多，
 * 只给静态提示的话，无法判断这次改动到底生效了没有。
 */
const scopeTip = computed(() => {
	const size = `每页 ${BANGUMI_SEARCH_PAGE_SIZE} 条`;
	const count = match.value?.candidates.length;
	return count ? `${size}，已取回 ${count} 条候选` : `${size}，页数越多候选越全，检索也越慢`;
});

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
 * 搜索范围一行。
 *
 * 放在步骤条与结果之间、且只在第一步显示：它在「开始同步」之前就要能改，
 * 匹配完还要能就地调整后重新匹配；第二步与搜索无关，留着只会让人以为它也作用于对齐。
 */
.scope {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 6px 8px;
	margin-bottom: 12px;
}

.scope-label {
	flex-shrink: 0;
	@include text.text(0.8125rem, 1.5, map.get(token.$theme, 'l-8'));
}

.scope-select {
	flex-shrink: 0;
	width: 88px;
}

.scope-tip {
	@include text.text(0.75rem, 1.5, map.get(token.$theme, 'l-5'));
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
