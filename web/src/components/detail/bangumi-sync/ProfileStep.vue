<template>
	<section class="profile-step">
		<p class="summary">{{ props.summaryText }}</p>

		<!-- 下载失败时提交会被拦下：这里把原因摆出来，用户可重新打开图片面板移除或重试 -->
		<ul v-if="props.imageFailures?.length" class="failures">
			<li v-for="(failure, index) in props.imageFailures" :key="index">{{ failure }}</li>
		</ul>

		<!--
			合并组按系列分 tab：每个系列写自己的库文件与 `.img`，平铺在一屏里分不清归属。
			只有一个系列时不渲染 tab 条（没有可切换的东西，多一行只是噪音）。
		-->
		<div v-if="props.tabs.length > 1" class="series-tabs" role="tablist" aria-label="按系列查看">
			<button
				v-for="tab in props.tabs"
				:key="tab.seriesId"
				type="button"
				role="tab"
				class="series-tab"
				:class="{ 'is-active': tab.seriesId === activeSeriesId }"
				:aria-selected="tab.seriesId === activeSeriesId"
				@click="activeSeriesId = tab.seriesId"
			>
				<span class="series-tab-title">{{ tab.title }}</span>
				<span class="series-tab-count">{{ tab.rows.length }} 季</span>
				<span v-if="tab.isMain" class="series-tab-main">主系列</span>
			</button>
		</div>

		<!--
			主季：每个系列各选各的。
			合并组里主系列与成员各有自己的一份页头资料，共用一个主季只会让主系列正常、
			成员单独打开时页头空着；候选只列这个系列自己的季。
		-->
		<div v-if="showSeriesGroup && activeTab && activeTab.mainSeasonOptions.length" class="group">
			<header class="group-head">
				<span class="group-title">系列主季</span>
				<span class="group-stat">{{ activeTab.title }}：页头的简介、日期、类型、状态取自这一季</span>
			</header>

			<div class="row" :class="{ changed: mainSeasonChanged }">
				<span class="row-check"></span>
				<span class="row-label">主季</span>
				<div class="row-body main-season-body">
					<el-radio-group
						:model-value="activeTab.mainSeasonId"
						:disabled="activeTab.mainSeasonOptions.length <= 1"
						@update:model-value="onMainSeasonChange"
					>
						<el-radio v-for="option in activeTab.mainSeasonOptions" :key="option.id" :value="option.id">
							{{ option.label }}
						</el-radio>
					</el-radio-group>
				</div>
				<span class="state" :class="mainSeasonChanged ? 'state--diff' : 'state--same'">
					{{ mainSeasonState }}
				</span>
			</div>
		</div>

		<!--
			系列资料：每个 tab 都是它自己那一份。
			合并组里主系列与成员各有独立的库文件，标题与封面都属于系列自身；只在主系列那栏给，
			成员在取消合并后就没有自己的名字与封面可展示，看起来像「这个系列从来没人同步过」。
			四项展示字段仍是主季的投影，由下面各季的资料行负责。
		-->
		<div v-if="showSeriesGroup && activeTab" class="group">
			<header class="group-head">
				<span class="group-title">系列资料</span>
				<span class="group-stat">{{ activeTab.title }}：标题与封面属它自己，其余四项取自它的主季</span>
			</header>

			<!--
				系列标题单独一行、可编辑：它与季标题互相独立，不从条目标题自动推断。
				初值是当前标题，用户不动就不提交；「用条目名」只是把条目标题填进输入框，仍需用户确认。
			-->
			<div class="row" :class="{ changed: seriesTitleChanged }">
				<span class="row-check"></span>
				<span class="row-label">系列标题</span>
				<div class="row-body title-body">
					<el-input
						class="title-input"
						:model-value="activeTab.seriesTitle"
						placeholder="留空则不修改"
						@update:model-value="onSeriesTitleChange"
					/>
					<div v-if="seriesTitleChanged || activeTab.seriesTitleSuggestions.length" class="suggest">
						<span v-if="activeTab.seriesTitleSuggestions.length" class="suggest-label">用条目名</span>
						<!-- 按钮单独一列：label 居左、按钮容器居右，长标题只在按钮内部换行 -->
						<div class="suggest-items">
							<button
								v-for="suggestion in activeTab.seriesTitleSuggestions"
								:key="suggestion"
								type="button"
								class="suggest-item"
								@click="onSeriesTitleChange(suggestion)"
							>
								{{ suggestion }}
							</button>
							<!-- 候选只列条目标题，切不回去时（原标题是自定义值）还需要一条明确的退路 -->
							<button
								v-if="seriesTitleChanged"
								type="button"
								class="suggest-item reset"
								@click="restoreTitle"
							>
								恢复原标题
							</button>
						</div>
					</div>
				</div>
				<span class="state" :class="seriesTitleChanged ? 'state--diff' : 'state--same'">
					{{ seriesTitleChanged ? '将替换' : '保持当前值' }}
				</span>
			</div>

			<!-- 封面图片：缩略图直接铺在行内，添加/修改都从这里进弹窗 -->
			<div class="row image-row">
				<span class="row-check"></span>
				<span class="row-label">封面图片</span>
				<div class="row-body thumbs">
					<button
						v-for="(url, index) in activeTab.seriesImageUrls"
						:key="`${url}-${index}`"
						class="thumb"
						:title="index === 0 ? '首图（封面）' : '点击修改'"
						@click="emit('pick-images', activeTab.imageNode)"
					>
						<img :src="url" alt="" />
						<span v-if="index === 0" class="thumb-tag">封面</span>
					</button>
					<button class="thumb thumb-add" @click="emit('pick-images', activeTab.imageNode)">
						<el-icon><Plus /></el-icon>
						<span>{{ activeTab.seriesImageUrls.length ? '修改' : '添加' }}</span>
					</button>
				</div>
				<span class="image-state">{{ imageStat(activeTab.seriesImageUrls.length) }}</span>
			</div>
		</div>

		<div v-for="row in activeTab?.rows ?? []" :key="row.seasonId" class="group">
			<header class="group-head">
				<span class="group-title">{{ row.title }}</span>
				<span class="chip chip--muted">{{ row.alignment }}</span>
				<span class="group-stat">{{ statText(row) }}</span>
			</header>

			<div class="row image-row">
				<span class="row-check"></span>
				<span class="row-label">封面图片</span>
				<div class="row-body thumbs">
					<button
						v-for="(url, index) in row.imageUrls"
						:key="`${url}-${index}`"
						class="thumb"
						:title="index === 0 ? '首图（封面）' : '点击修改'"
						@click="emit('pick-images', row.seasonId)"
					>
						<img :src="url" alt="" />
						<span v-if="index === 0" class="thumb-tag">封面</span>
					</button>
					<button class="thumb thumb-add" @click="emit('pick-images', row.seasonId)">
						<el-icon><Plus /></el-icon>
						<span>{{ row.imageUrls.length ? '修改' : '添加' }}</span>
					</button>
				</div>
				<span class="image-state">{{ imageStat(row.imageUrls.length) }}</span>
			</div>

			<!-- 归属先于字段：先确认「这一季要不要独立成卡」，再核对写进卡片的资料 -->
			<div class="row" :class="{ changed: !row.entrySame }">
				<el-checkbox
					:model-value="row.entryChecked"
					:disabled="row.entrySame"
					@update:model-value="onEntryChange(row.index, $event)"
				/>
				<span class="row-label">独立展示</span>
				<div class="row-body">
					<span class="value" :class="{ new: !row.entrySame }">
						{{ row.entrySame ? '已作为独立条目展示' : '同步后作为独立条目展示' }}
					</span>
				</div>
				<span class="state" :class="row.entrySame ? 'state--same' : 'state--diff'">
					{{ row.entrySame ? '保持当前' : '将独立成卡' }}
				</span>
			</div>

			<div v-for="field in row.fields" :key="field.key" class="row" :class="{ changed: !field.same }">
				<el-checkbox
					:model-value="field.checked"
					:disabled="field.same"
					@update:model-value="onFieldChange(row.index, field.key, $event)"
				/>
				<span class="row-label">{{ field.label }}</span>

				<div class="row-body">
					<!-- 短字段：无变化只显示一份值，变化时「当前 → 改为」 -->
					<template v-if="field.key !== 'description'">
						<template v-if="field.same">
							<span class="value" :title="field.to">{{ field.to }}</span>
						</template>
						<template v-else>
							<span class="value old" :title="field.from">{{ field.from }}</span>
							<el-icon class="swap"><Right /></el-icon>
							<span class="value new" :title="field.to">{{ field.to }}</span>
						</template>
					</template>
				</div>

				<span class="state" :class="field.same ? 'state--same' : 'state--diff'">
					{{ field.same ? '保持当前值' : '将替换' }}
				</span>

				<!-- 简介可能上百字，逐字比对才是用户真正要看的内容，不做截断 -->
				<div v-if="field.key === 'description' && !field.same" class="long">
					<div class="long-item">
						<span class="long-label">当前</span>
						<p class="long-text old-text">{{ field.from }}</p>
					</div>
					<div class="long-item">
						<span class="long-label">改为</span>
						<p class="long-text new-text">{{ field.to }}</p>
					</div>
				</div>
			</div>

			<ul v-if="row.warnings.length" class="notes">
				<li v-for="(warning, warningIndex) in row.warnings" :key="warningIndex">{{ warning }}</li>
			</ul>
		</div>
	</section>
</template>

<script setup lang="ts">
import type { BangumiProfileFieldKey, BangumiProfileSeriesTab, BangumiSeasonProfileRow } from './useBangumiSync';
import type { CheckboxValueType } from 'element-plus';
import { Plus, Right } from '@element-plus/icons-vue';

/**
 * 同步的第二步：确认系列封面、逐季资料与「是否独立成卡」。
 *
 * 只有绑定到 Bangumi 条目的季会出现在这里（未绑定的季留在匹配步骤的「并入」选择器），
 * 因此每一行都可以独立成卡。字段各自独立勾选：只写标题、不写简介是合法组合，
 * 设计里没有「必须填齐」的限制。
 *
 * 组件只回传勾选变化，不拼提交结构——`buildApplyInput()` 统一负责。
 */
const props = defineProps<{
	/**
	 * 是否渲染「系列封面」分组。
	 *
	 * 季级同步只处理这一季，主节点图集不归它管，分组留着只会给出一个永远空着的封面行。
	 */
	showSeries?: boolean;
	/** 按系列分组的资料行；子 tab 在只有一个系列时自动隐藏 */
	tabs: BangumiProfileSeriesTab[];
	summaryText: string;
	/** 上次提交时下载失败的图片；非空说明提交被拦下 */
	imageFailures?: string[];
}>();

const emit = defineEmits<{
	(e: 'update-field', index: number, key: BangumiProfileFieldKey, value: boolean): void;
	(e: 'update-entry', index: number, value: boolean): void;
	(e: 'update-series-title', seriesId: string, value: string): void;
	(e: 'update-main-season', seriesId: string, value: string): void;
	(e: 'pick-images', nodeKey: string): void;
}>();

/** 是否渲染系列信息分组；未显式传入时按「是系列级」处理，保持既有行为 */
const showSeriesGroup = computed(() => props.showSeries !== false);

/** 当前展开的系列 tab；首帧可能还没有数据，齐了以后默认落在主系列 */
const activeSeriesId = ref('');

watch(
	() => props.tabs,
	(tabs) => {
		if (tabs.some((tab) => tab.seriesId === activeSeriesId.value)) {
			return;
		}
		activeSeriesId.value = (tabs.find((tab) => tab.isMain) ?? tabs[0])?.seriesId ?? '';
	},
	{ immediate: true },
);

const activeTab = computed(() => props.tabs.find((tab) => tab.seriesId === activeSeriesId.value) ?? props.tabs[0]);

/**
 * 当前 tab 的系列标题是否真的被改过。
 *
 * 初值就是该系列当前标题，不动不写；空串表示「不修改」（清空要回默认值，走详情页标题框），
 * 所以判「非空且与初值不同」。每个 tab 各判各的，切过去不会把上一个系列的改动带过来。
 */
const seriesTitleChanged = computed(() => {
	const tab = activeTab.value;
	if (!tab) {
		return false;
	}
	const value = tab.seriesTitle.trim();
	return Boolean(value) && value !== tab.seriesTitleInitial.trim();
});

function onSeriesTitleChange(value: string) {
	const seriesId = activeTab.value?.seriesId;
	if (!seriesId) {
		return;
	}
	emit('update-series-title', seriesId, value);
}

/** 恢复成打开对话框时的标题：改了才显示这个按钮，没改时它只会是噪音 */
function restoreTitle() {
	const tab = activeTab.value;
	if (tab) {
		onSeriesTitleChange(tab.seriesTitleInitial);
	}
}

/**
 * 当前 tab 这一系列的主季是否真的换了。
 *
 * 读的是 `activeTab` 自己的三个值，不是全局一份：主系列与成员各选各的，
 * 在成员的 tab 上看到的状态必须只反映这个成员。
 * 唯一季时默认就选中，没主季的系列因此会显示「将设为主季」。
 */
const mainSeasonChanged = computed(() => {
	const tab = activeTab.value;
	if (!tab || !tab.mainSeasonId) {
		return false;
	}
	return tab.mainSeasonId !== tab.mainSeasonInitial;
});

const mainSeasonState = computed(() => {
	if (!mainSeasonChanged.value) {
		return '保持当前值';
	}
	return activeTab.value?.mainSeasonInitial ? '将切换' : '将设为主季';
});

function onMainSeasonChange(value: string | number | boolean | undefined) {
	const seriesId = activeTab.value?.seriesId;
	if (!seriesId) {
		return;
	}
	emit('update-main-season', seriesId, String(value ?? ''));
}

/** 这一季有多少处会变化：资料字段 + 归属 */
/**
 * 图片行的右栏文案。
 *
 * 只说「共几张」：已选区默认用当前图集预填，写「已选」会让人以为动过；
 * 而它也不参与「将替换 / 保持当前值」那套红绿状态——图片不是 diff 出来的值。
 */
function imageStat(count: number) {
	return count ? `共 ${count} 张` : '未选择';
}

function statText(row: BangumiSeasonProfileRow) {
	const count = row.fields.filter((field) => !field.same).length + (row.entrySame ? 0 : 1);
	return count ? `将更新 ${count} 处` : '与当前一致';
}

function onFieldChange(index: number, key: BangumiProfileFieldKey, value: CheckboxValueType) {
	emit('update-field', index, key, Boolean(value));
}

function onEntryChange(index: number, value: CheckboxValueType) {
	emit('update-entry', index, Boolean(value));
}
</script>

<style scoped lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;
@use '@/scss/mixin/text.scss' as text;

/**
 * 样式与 `PreviewStep` 对齐：同步确认页三步共用一套行结构，
 * 差异只在这里多一行「独立展示」，不另起一套视觉。
 */
.series-tabs {
	display: flex;
	flex-wrap: wrap;
	gap: 6px;
	margin-bottom: 10px;
	padding: 4px;
	border-radius: 10px;
	background-color: map.get(token.$theme, 'd-5');
}

/**
 * 系列 tab：标题可能很长（合并成员常是另一部作品的完整名字），
 * 允许换行、不截断；当前项铺主题色，未选中项用与卡片同档的弱底。
 */
.series-tab {
	display: inline-flex;
	align-items: baseline;
	gap: 6px;
	max-width: 100%;
	padding: 5px 10px;
	border: 0;
	border-radius: 7px;
	background-color: transparent;
	color: map.get(token.$theme, 'l-6');
	font-size: 0.8125rem;
	line-height: 1.5;
	text-align: left;
	cursor: pointer;
	transition:
		background-color 0.16s ease,
		color 0.16s ease;

	&:hover {
		background-color: rgba(255, 255, 255, 0.06);
		color: map.get(token.$theme, 'l-8');
	}

	&.is-active {
		background-color: map.get(token.$theme, 'primary');
		color: map.get(token.$theme, 'l-9');
	}

	.series-tab-title {
		overflow-wrap: anywhere;
	}

	.series-tab-count,
	.series-tab-main {
		flex-shrink: 0;
		font-size: 0.6875rem;
		opacity: 0.8;
	}
}

.summary {
	margin: 0 0 10px;
	padding: 8px 12px;
	border-radius: 8px;
	background-color: map.get(token.$theme, 'd-4');
	@include text.text(0.75rem, 1.6, map.get(token.$theme, 'l-6'));
}

.group {
	padding: 14px 16px;
	border-radius: 10px;
	background-color: map.get(token.$theme, 'd-4');

	&:not(:last-child) {
		margin-bottom: 10px;
	}
}

.group-head {
	display: flex;
	align-items: center;
	gap: 8px;
	margin-bottom: 10px;
}

.group-title {
	min-width: 0;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
	@include text.text(0.875rem, 1.5, map.get(token.$theme, 'l-9'));
	font-weight: 600;
}

.group-stat {
	flex-shrink: 0;
	margin-left: auto;
	@include text.text(0.75rem, 1.5, map.get(token.$theme, 'l-6'));
}

.chip {
	flex-shrink: 0;
	padding: 0 6px;
	border: 1px solid transparent;
	border-radius: 4px;
	@include text.text(0.6875rem, 1.7);
	white-space: nowrap;
}

.chip--muted {
	border-color: map.get(token.$theme, 'd-1');
	color: map.get(token.$theme, 'l-7');
}

.state {
	display: inline-flex;
	flex-shrink: 0;
	align-items: center;
	gap: 5px;
	@include text.text(0.75rem, 1.6, map.get(token.$theme, 'l-7'));

	&::before {
		content: '';
		width: 5px;
		height: 5px;
		border-radius: 50%;
		background-color: currentColor;
		opacity: 0.6;
	}
}

/** 一致性用语义色：绿=保持、红=替换，与 diff 的阅读习惯一致（与 PreviewStep 同一套） */
.state--same {
	color: #8fd67a;
}

.state--diff {
	color: #ff8f8f;

	&::before {
		opacity: 1;
	}
}

.row {
	display: grid;
	grid-template-columns: auto 4.2em minmax(0, 1fr) auto;
	align-items: center;
	gap: 0 10px;
	padding: 7px 10px;
	border-radius: 8px;
	@include text.text(0.8125rem, 1.5);
	transition: background-color 0.15s ease;

	& + .row {
		margin-top: 6px;
	}

	&:hover {
		background-color: map.get(token.$theme, 'd-3');
	}

	&.changed {
		background-color: map.get(token.$theme, 'd-3');
	}

	// 勾选框默认 32px 高，会把整行撑出多余留白
	.el-checkbox {
		height: auto;
		margin-right: 0;
	}
}

.row-label {
	@include text.text(0.8125rem, 1.5, map.get(token.$theme, 'l-7'));
	white-space: nowrap;
}

.row-body {
	display: flex;
	align-items: center;
	gap: 8px;
	min-width: 0;
}

.value {
	min-width: 0;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
	@include text.text(0.8125rem, 1.5, map.get(token.$theme, 'l-8'));
}

.value.old {
	color: map.get(token.$theme, 'l-5');
}

.value.new {
	color: map.get(token.$theme, 'l-9');
	font-weight: 500;
}

.swap {
	flex-shrink: 0;
	color: map.get(token.$theme, 'l-5');
}

.long {
	grid-column: 2 / -1;
	display: flex;
	flex-direction: column;
	gap: 6px;
	margin-top: 6px;
}

.long-item {
	display: flex;
	align-items: flex-start;
	gap: 8px;
	min-width: 0;
}

.long-label {
	flex-shrink: 0;
	width: 3em;
	padding-top: 2px;
	@include text.text(0.6875rem, 1.8, map.get(token.$theme, 'l-6'));
}

.long-text {
	flex: 1;
	min-width: 0;
	margin: 0;
	@include text.text(0.8125rem, 1.7);
	white-space: pre-wrap;
	overflow-wrap: anywhere;
}

.old-text {
	color: map.get(token.$theme, 'l-6');
}

.new-text {
	color: map.get(token.$theme, 'l-9');
}

/**
 * 系列标题行：输入框 + 「用条目名」候选。
 *
 * 输入框占满 body 列：标题常常很长，这里不做截断。
 *
 * 候选分成「label 列 + 按钮容器」两列，不放在同一个会换行的 flex 里：同一个 flex 换行时
 * 按钮会掉到 label 正下方，看起来像 label 底下又长出一块按钮区。按钮容器自己
 * `flex-wrap`，长标题只在按钮内部换行（`max-width: 100%`）、按钮之间再换行，
 * 不用省略号 + title——悬停提示在确认页里只是多一步，读全名才是重点。
 */
.title-body {
	flex-direction: column;
	align-items: stretch;
	gap: 6px;
}

.title-input {
	width: 100%;
	// 与同页其它行的高度配合：默认 40px 会把这一行撑得比资料行高一头
	--el-component-size: 32px;
}

.suggest {
	display: flex;
	align-items: flex-start;
	gap: 8px;
}

.suggest-label {
	flex-shrink: 0;
	// 与首行按钮文字对齐：按钮有 3px 上内边距
	padding-top: 3px;
	@include text.text(0.6875rem, 1.5, map.get(token.$theme, 'l-6'));
}

.suggest-items {
	display: flex;
	flex: 1;
	flex-wrap: wrap;
	gap: 6px;
	min-width: 0;
}

.suggest-item {
	max-width: 100%;
	padding: 3px 8px;
	border: 0;
	border-radius: 4px;
	// 弱底胶囊：与「共 N 张」同档，不抢输入框的注意力
	background-color: rgba(255, 255, 255, 0.06);
	color: map.get(token.$theme, 'l-8');
	font-size: 0.75rem;
	line-height: 1.5;
	text-align: left;
	// 超过最大宽度就换行，不截断、不加 title
	white-space: normal;
	overflow-wrap: anywhere;
	cursor: pointer;
	transition: background-color 0.15s ease;

	&:hover {
		background-color: rgba(255, 255, 255, 0.12);
	}

	// 退路按钮：虚线描边、无底色，与「条目名」这类可选项在视觉上分开
	&.reset {
		border: 1px dashed rgba(255, 255, 255, 0.2);
		background-color: transparent;
		color: map.get(token.$theme, 'l-7');

		&:hover {
			border-color: rgba(255, 255, 255, 0.32);
			background-color: rgba(255, 255, 255, 0.06);
		}
	}
}

/**
 * 主季单选：候选通常 1–3 个，标签是季标题（可能很长）。
 *
 * 长标题**换行显示全名**，不截断、不加 title：这是确认「资料取哪一季」的地方，
 * 两季标题只差一个「第二季」时，截断后根本分不出谁是谁。
 * `el-radio` 默认 `white-space: nowrap` + 32px 高，这里放开换行并把勾选圈对齐首行。
 */
.main-season-body {
	flex-wrap: wrap;
	gap: 4px 8px;

	// 间距加在 radio-group 内部：它自己是一个整体，外层 gap 只会把它整体推开
	.el-radio-group {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 16px;
	}

	.el-radio {
		height: auto;
		min-height: 22px;
		margin-right: 0;
		align-items: flex-start;
		white-space: normal;
		line-height: 1.5;
	}

	// 勾选圈按首行文字定位：多行标题时居中会飘到两行中间
	:deep(.el-radio__input) {
		margin-top: 2px;
	}

	/**
	 * 文字色按主题色阶重定，不跟 EP 的强调色。
	 *
	 * EP 的选中态 label 取 `--el-color-primary`（这里是主题紫），落在同样偏紫的分组底上
	 * 几乎看不见；纯白（`$text-color-primary`）又会在深色底上发飘，白得和主题脱节。
	 *
	 * 取「未选中 = l-5（偏暗的紫）、选中 = l-7（60% 白混 40% 基色）+ 加粗」：
	 * 选中项带着明确的主题紫调，靠亮两档与字重区分，不靠纯白抢注意力。
	 * 等级高的色阶（l-8 / l-9）紫调会被稀释到接近白，正是要避开的。
	 */
	:deep(.el-radio__label) {
		// 长标题换行显示全名，不截断
		white-space: normal;
		overflow-wrap: anywhere;
		color: map.get(token.$theme, 'l-5');
	}

	:deep(.el-radio.is-checked .el-radio__label) {
		color: map.get(token.$theme, 'l-7');
		font-weight: 600;
	}
}

/**
 * 图片行：与资料行同一套网格，勾选列留空。
 *
 * 缩略图 32×42（与季卡比例一致）：它只用来确认「选了哪几张、第一张是什么」，
 * 挑选与排序在弹窗里做。`添加 / 修改` 是虚线格子，永远是最后一个。
 */
.image-row {
	align-items: center;
}

/**
 * 行间距统一为 6px（见 `.row + .row`）。
 *
 * 标题行（含输入框）与封面行（缩略图）比普通资料行更高，早先用过「资料行 2px、
 * 图片行 6px」的两档；但三块 hover 高亮面板上下相接时，2px 的缝几乎看不见，
 * 两行会连成一块，而且与图片行那道缝一窄一宽显得不齐。现在一律 6px。
 */

.row-check {
	width: 16px;
}

.thumbs {
	flex-wrap: wrap;
	gap: 8px;
}

.thumb {
	position: relative;
	flex: none;
	width: 48px;
	height: 64px;
	overflow: hidden;
	padding: 0;
	border: 1px solid map.get(token.$theme, 'd-1');
	border-radius: 4px;
	background-color: map.get(token.$theme, 'd-5');
	cursor: pointer;
	transition: border-color 0.15s ease;

	img {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: cover;
	}

	&:hover {
		border-color: map.get(token.$theme, 'primary');
	}
}

.thumb-tag {
	position: absolute;
	left: 0;
	bottom: 0;
	width: 100%;
	text-align: center;
	background-color: rgb(0 0 0 / 55%);
	@include text.text(0.5625rem, 1.6, #fff);
}

.thumb-add {
	display: flex;
	flex-direction: row;
	align-items: center;
	justify-content: center;
	gap: 4px;
	width: auto;
	min-width: 84px;
	padding: 0 12px;
	border-style: dashed;
	color: map.get(token.$theme, 'l-6');
	@include text.text(0.75rem, 1.4);

	&:hover {
		color: map.get(token.$theme, 'primary');
		border-color: map.get(token.$theme, 'primary');
	}
}

.image-state {
	flex-shrink: 0;
	@include text.text(0.75rem, 1.6, map.get(token.$theme, 'l-6'));
}

/** 下载失败的提示：红底但只占一行，不抢资料行的注意力 */
.failures {
	margin: 0 0 10px;
	padding: 8px 12px 8px 26px;
	border-radius: 8px;
	background-color: rgb(255 143 143 / 12%);
	@include text.text(0.75rem, 1.6, #ff8f8f);
}

.notes {
	margin: 10px 0 0;
	padding-left: 18px;
	@include text.text(0.75rem, 1.6, map.get(token.$theme, 'l-6'));
}
</style>
