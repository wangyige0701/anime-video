<template>
	<div class="sync-dialog">
		<div class="steps">
			<span class="step" :class="{ active: started && step === 0, done: step > 0 }">
				<span class="step-index">
					<el-icon v-if="step > 0"><Check /></el-icon>
					<template v-else>1</template>
				</span>
				{{ isSeries ? '匹配季与条目' : '匹配条目' }}
			</span>
			<el-icon class="step-arrow"><Right /></el-icon>
			<span class="step" :class="{ active: started && step === 1, done: step > 1 }">
				<span class="step-index">
					<el-icon v-if="step > 1"><Check /></el-icon>
					<template v-else>2</template>
				</span>
				确认资料
			</span>
			<el-icon class="step-arrow"><Right /></el-icon>
			<span class="step" :class="{ active: started && step === 2 }">
				<span class="step-index">3</span>
				确认剧集
			</span>
		</div>

		<div v-if="isSeries && step === 0 && !started" class="scope-row">
			<SearchScope
				v-model="searchPages"
				v-model:member-keywords="memberKeywords"
				:member-titles="props.mergedTitles"
			/>
		</div>

		<div v-loading="busy" class="body">
			<el-scrollbar max-height="calc(80vh - 150px)">
				<div v-if="!started" class="intro">
					<p class="intro-title">
						<template v-if="isSeries">
							将检索 Bangumi 上与「{{ props.title || '当前系列' }}」对应的条目
						</template>
						<template v-else> 将检索 Bangumi 上与「{{ props.title || '这一季' }}」对应的条目 </template>
					</p>
					<ul class="intro-list">
						<li v-if="isSeries">
							本地共 {{ props.scope.snapshot.seasons.length }} 个季<template
								v-if="props.mergedTitles.length"
							>
								，含合并系列 {{ props.mergedTitles.join('、') }}
							</template>
						</li>
						<!-- 季级只处理这一季：说明里不出现「系列 / 合并」这些它不会碰的范围 -->
						<li v-else>
							只处理这一季的
							{{ props.scope.snapshot.seasons[0]?.episodeIds.length ?? 0 }} 个文件，其它季不受影响
						</li>
						<li>
							{{
								isSeries
									? '先搜索候选条目并按季给出建议，你可以逐个调整'
									: '先确认这一季对应的条目，你可以随时改'
							}}
						</li>
						<li>检索与预览都不会改动数据，只有点「应用」才会写入</li>
					</ul>
				</div>
				<MatchStep
					v-else-if="step === 0"
					v-model:hint="matchHint"
					v-model:pages="searchPages"
					v-model:member-keywords="memberKeywords"
					:member-titles="isSeries ? props.mergedTitles : []"
					:seasons="seasons"
					:candidates="candidates"
					:notes="matchNotes"
					:matching="status.matching"
					:progress-text="progressText"
					@update-subjects="setSubjectIds"
				/>
				<ProfileStep
					v-else-if="step === 1 && preview && diff"
					:show-series="isSeries"
					:fields="seriesFields"
					:series-selection="selection.series"
					:series-changed="seriesChangedCount"
					:rows="profileRows"
					:summary-text="summaryText"
					:series-image-urls="seriesImageUrls"
					:image-failures="imageFailures"
					@update-series="setSeriesField"
					@update-field="setSeasonProfileField"
					@update-entry="setSeasonEntry"
					@pick-images="pickImages"
				/>
				<PreviewStep
					v-else-if="preview && diff"
					v-model:hint="alignHint"
					:preview="preview"
					:diff="diff"
					:snapshot="props.scope.snapshot"
					:selection="selection"
					:summary-text="summaryText"
					:previewing="status.previewing"
					@update-season-order="setSeasonOrder"
					@update-episode="setEpisodeTitle"
					@select-all="setAllEpisodes"
				/>
			</el-scrollbar>
		</div>
	</div>
</template>

<script setup lang="ts">
import type { DialogManager } from '@/utils/dialog';
import type { BangumiFooterKey } from '@/utils/bangumiSync';
import type { BangumiSyncScope } from './useBangumiSync';
import type { ImagePick } from '@/utils/bangumiImagePick';
import { openDialog } from '@/utils/dialog';
import { SERIES_IMAGE_NODE } from '@/utils/bangumiImagePick';
import ImagePicker from './ImagePicker.vue';
import { Check, Right } from '@element-plus/icons-vue';
import MatchStep from './MatchStep.vue';
import ProfileStep from './ProfileStep.vue';
import SearchScope from './SearchScope.vue';
import PreviewStep from './PreviewStep.vue';
import { useBangumiSync } from './useBangumiSync';

/**
 * 同步对话框的内容：步骤条、两步面板与页脚按钮。
 *
 * 页面不写在这里——匹配与预览各是一个组件，流程与派生状态在 `useBangumiSync`。
 * 这里只做三件事：把状态接到子组件、按步骤改写页脚按钮、请求进行中禁止关闭。
 *
 * `scope` 由调用方传入：对话框挂在独立的应用里，拿不到详情页的 provide，
 * 因此「要同步哪里、调哪组接口、拿什么快照」都随这个对象进来。
 */
const props = withDefaults(
	defineProps<{
		/** 同步范围：系列（合并组）或单个季 */
		scope: BangumiSyncScope;
		/** 说明页展示的名字：系列标题或季标题 */
		title?: string;
		dialog: DialogManager<number>;
		/** 被合并系列的标题，说明页用它讲清检索范围；季级不传 */
		mergedTitles?: string[];
		/** 系列目录绝对路径：图片面板用它拼 `.img/x.jpg` 的展示地址 */
		seriesPath: string;
	}>(),
	{
		title: '',
		mergedTitles: () => [],
	},
);

/** 季级与系列级共用流程，只有说明文案与「系列信息」分组需要区分 */
const isSeries = computed(() => props.scope.kind === 'series');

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
	searchPages,
	memberKeywords,
	progressText,
	preview,
	diff,
	selection,
	seriesFields,
	seriesChangedCount,
	profileRows,
	summaryText,
	seriesImageUrls,
	imagePicks,
	imageFailures,
	imageSubjectsOf,
	setImagePicks,
	start,
	loadMatch,
	setSubjectIds,
	toMatchStep,
	toProfileStep,
	toEpisodeStep,
	loadPreview,
	submit,
	setSeriesField,
	setSeasonProfileField,
	setSeasonEntry,
	setSeasonOrder,
	setEpisodeTitle,
	setAllEpisodes,
	footer,
} = useBangumiSync(props);

/** 页脚按钮的行为：按钮集合由 `describeSyncFooter()` 决定，这里只按 key 接线 */
const actions: Record<BangumiFooterKey, () => void> = {
	cancel: () => props.dialog.cancel(),
	start: () => void start(),
	rematch: () => void loadMatch(),
	// 第一步的「上一步」回匹配；第二步的「上一步」回资料
	back: () => (step.value === 1 ? toMatchStep() : toProfileStep()),
	next: toEpisodeStep,
	realign: () => void loadPreview(),
	preview: () => void loadPreview(),
	apply: () => void apply(),
};

/**
 * 打开某个节点的图片选择面板。
 *
 * 面板是独立的应用（与对话框同一套 `openDialog`），只能拿到纯数据：
 * 可选条目、已选序列、系列目录。取消时返回 null，不改动现有选择。
 */
async function pickImages(nodeKey: string) {
	const nodeTitle =
		nodeKey === SERIES_IMAGE_NODE
			? props.title || '系列主节点'
			: (preview.value?.seasons.find((season) => season.seasonId === nodeKey)?.path ?? '这一季');
	const picked = await openDialog<ImagePick[]>({
		component: ImagePicker,
		title: `选择图片 · ${nodeTitle}`,
		dialogProps: { width: '760px', top: '6vh', closeOnClickModal: false },
		componentProps: {
			subjects: imageSubjectsOf(nodeKey),
			picks: imagePicks.value[nodeKey] ?? [],
			seriesId: props.scope.seriesId,
			seriesPath: props.seriesPath,
		},
	}).catch(() => null);
	if (picked) {
		setImagePicks(nodeKey, picked);
	}
}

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

.scope-row {
	display: flex;
	justify-content: flex-end;
	margin: -2px 0 8px;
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
