<template>
	<div class="sync-dialog">
		<StepBar
			:steps="[isSeries ? '匹配季与条目' : '匹配条目', '确认资料', '确认剧集']"
			:step="step"
			:started="status.started"
		/>

		<!--
			检索参数单独一行、水平居中：它是「这次检索怎么查」的参数，
			不属于下面三个步骤里的任何一步，所以摆在步骤条与内容之间居中，
			而不是贴右侧——贴右时它和步骤条第三格、卡片右缘三者看起来都不齐。
			季级同样要摆：不开这一步，季页只能先点「开始同步」触发一次检索，
			之后才在匹配步骤里看到页数与关键词（想先调范围再搜就做不到）。
		-->
		<div v-if="step === 0 && !status.started" class="scope-row">
			<SearchScope
				v-model="searchPages"
				v-model:member-keywords="memberKeywords"
				v-model:custom-keywords="customKeywords"
				:keyword-options="keywordOptions"
			/>
		</div>

		<div v-loading="busy" class="body">
			<el-scrollbar max-height="calc(80vh - 150px)">
				<div v-if="!status.started" class="intro">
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
					v-model:custom-keywords="customKeywords"
					:keyword-options="keywordOptions"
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
					:tabs="profileTabs"
					:summary-text="summaryText"
					:image-failures="imageFailures"
					@update-series-title="setSeriesTitle"
					@update-main-season="setMainSeason"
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
import { previewSeasonHeading } from '@/utils/bangumiSync';
import type { BangumiSyncScope } from './useBangumiSync';
import type { ImagePick } from '@/utils/bangumiImagePick';
import { openDialog } from '@/utils/dialog';
import { isSeriesImageNode } from '@/utils/bangumiImagePick';
import ImagePicker from './ImagePicker.vue';
import StepBar from '@/components/common/StepBar.vue';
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
		/** 打开时的主季 id：确认页据此默认选中并标出「与当前一致」 */
		mainSeasonId?: string;
		dialog: DialogManager<number>;
		/** 被合并系列的标题，说明页用它讲清检索范围；季级不传 */
		mergedTitles?: string[];
	}>(),
	{
		title: '',
		mainSeasonId: '',
		mergedTitles: () => [],
	},
);

/** 季级与系列级共用流程，只有说明文案与「系列信息」分组需要区分 */
const isSeries = computed(() => props.scope.kind === 'series');

/**
 * 可勾选的候选关键词：合并成员标题 + 本地季标题。
 *
 * 季标题（「第一季」「第二季」）单独搜没意义，但和系列名一起能命中独立条目的续作/OVA；
 * 合并成员的标题则覆盖「续作换了名字」的情况。去重、去空后交给浮层逐个勾选。
 *
 * 季级固定为空：季级检索接口不接受成员关键词，而且候选里只有这一季自己的标题
 * （与主检索词相同），勾了也不会生效——不显示比「显示了但没用」好。
 */
const keywordOptions = computed(() => {
	if (!isSeries.value) {
		return [];
	}
	return [
		...new Set(
			[...props.mergedTitles, ...props.scope.snapshot.seasons.map((season) => season.title)]
				.map((value) => value.trim())
				.filter(Boolean),
		),
	];
});

const {
	status,
	step,
	busy,
	seasons,
	matchHint,
	alignHint,
	candidates,
	matchNotes,
	searchPages,
	memberKeywords,
	customKeywords,
	progressText,
	preview,
	diff,
	selection,
	setSeriesTitle,
	setMainSeason,
	profileRows,
	profileTabs,
	summaryText,
	imagePicks,
	imageFailures,
	imageSubjectsOf,
	nodeTargetOf,
	setImagePicks,
	start,
	loadMatch,
	setSubjectIds,
	toMatchStep,
	toProfileStep,
	toEpisodeStep,
	loadPreview,
	submit,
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
 * 可选条目、已选序列、目录。**目录按节点取**：合并组里成员季与成员系列都有自己的
 * 系列与 `.img`，用主系列会让「已有图片」列表列出别人家的图，选出的引用在成员
 * 自己的目录里也不存在。取消时返回 null，不改动现有选择。
 */
async function pickImages(nodeKey: string) {
	const seasonIndex = preview.value?.seasons.findIndex((season) => season.seasonId === nodeKey) ?? -1;
	const season = seasonIndex >= 0 ? preview.value?.seasons[seasonIndex] : null;
	const nodeTitle = isSeriesImageNode(nodeKey)
		? `${profileTabs.value.find((tab) => tab.imageNode === nodeKey)?.title ?? props.title ?? ''} 封面`.trim()
		: season
			? previewSeasonHeading(season, seasonIndex)
			: '这一季';
	const target = nodeTargetOf(nodeKey);
	const picked = await openDialog<ImagePick[]>({
		component: ImagePicker,
		title: `选择图片 · ${nodeTitle}`,
		dialogProps: {
			class: 'bangumi-image-picker-dialog',
			width: '760px',
			top: '2vh',
			closeOnClickModal: false,
		},
		componentProps: {
			subjects: imageSubjectsOf(nodeKey),
			picks: imagePicks.value[nodeKey] ?? [],
			seriesId: target.seriesId,
			seriesPath: target.seriesPath,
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
 * 检索参数行（搜索范围 / 额外关键词）。
 *
 * 位置仍是「步骤条下方、靠右」，但要在上下之间**垂直居中**：
 * 步骤条与说明卡片之间留 5px + 行高 + 5px，行内用 `align-items: center` 让控件坐在这段空隙正中。
 * 之前用 `margin-top: -2px` 贴住步骤条、下面却留 8px，控件明显偏上；直接加 padding 又会把总空隙撑大。
 */
.scope-row {
	display: flex;
	align-items: center;
	justify-content: flex-end;
	// 文案盒只有 17px，汉字重心偏下：上方给 5px、下方给 8px，
	// 视觉上才正好落在步骤条与卡片中间（等值时看起来贴着下面那张卡）
	padding-top: 5px;
}

.scope-row + .body {
	margin-top: 8px;
}

.body {
	// 步骤条与内容之间必须有间隙：两者都是卡片，贴死会读成一块。
	// 有检索参数行时由那一行自己撑开（见 `.scope-row + .body`），这里只管季级
	margin-top: 10px;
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
