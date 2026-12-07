<template>
	<section class="profile-step">
		<p class="summary">{{ props.summaryText }}</p>

		<!-- 下载失败时提交会被拦下：这里把原因摆出来，用户可重新打开图片面板移除或重试 -->
		<ul v-if="props.imageFailures?.length" class="failures">
			<li v-for="(failure, index) in props.imageFailures" :key="index">{{ failure }}</li>
		</ul>

		<div v-if="showSeriesGroup" class="group">
			<header class="group-head">
				<span class="group-title">系列信息</span>
				<span v-if="props.seriesChanged" class="group-stat">
					将更新 {{ props.seriesChanged }} 项，其余保持当前值
				</span>
				<span v-else class="group-stat">全部与当前一致，无需更新</span>
			</header>

			<!-- 封面图片：缩略图直接铺在行内，添加/修改都从这里进弹窗 -->
			<div class="row image-row">
				<span class="row-check"></span>
				<span class="row-label">封面图片</span>
				<div class="row-body thumbs">
					<button
						v-for="(url, index) in props.seriesImageUrls ?? []"
						:key="`${url}-${index}`"
						class="thumb"
						:title="index === 0 ? '首图（封面）' : '点击修改'"
						@click="emit('pick-images', SERIES_IMAGE_NODE)"
					>
						<img :src="url" alt="" />
						<span v-if="index === 0" class="thumb-tag">封面</span>
					</button>
					<button class="thumb thumb-add" @click="emit('pick-images', SERIES_IMAGE_NODE)">
						<el-icon><Plus /></el-icon>
						<span>{{ props.seriesImageUrls?.length ? '修改' : '添加' }}</span>
					</button>
				</div>
				<span class="image-state">{{ imageStat(props.seriesImageUrls?.length ?? 0) }}</span>
			</div>

			<div v-for="field in props.fields" :key="field.key" class="row" :class="{ changed: !field.same }">
				<el-checkbox
					:model-value="props.seriesSelection[field.key]"
					:disabled="field.same"
					@update:model-value="onSeriesChange(field.key, $event)"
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
		</div>

		<div v-for="(row, index) in props.rows" :key="row.seasonId" class="group">
			<header class="group-head">
				<span class="group-title">{{ row.path }}</span>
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
					@update:model-value="onEntryChange(index, $event)"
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
					@update:model-value="onFieldChange(index, field.key, $event)"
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
import type { BangumiProfileFieldKey, BangumiSeasonProfileRow, BangumiSeriesField } from './useBangumiSync';
import type { BangumiSeriesSelection } from '@/utils/bangumiSync';
import type { CheckboxValueType } from 'element-plus';
import { Plus, Right } from '@element-plus/icons-vue';
import { SERIES_IMAGE_NODE } from '@/utils/bangumiImagePick';

/**
 * 同步的第二步：确认系列主节点字段、逐季资料与「是否独立成卡」。
 *
 * 只有绑定到 Bangumi 条目的季会出现在这里（未绑定的季留在匹配步骤的「并入」选择器），
 * 因此每一行都可以独立成卡。字段各自独立勾选：只写标题、不写简介是合法组合，
 * 设计里没有「必须填齐」的限制。
 *
 * 组件只回传勾选变化，不拼提交结构——`buildApplyInput()` 统一负责。
 */
const props = defineProps<{
	/**
	 * 是否渲染「系列信息」分组。
	 *
	 * 季级同步不写系列字段（服务端季级 apply 也没有 series 段），
	 * 分组留着只会给出一排永远「保持当前值」的空行。
	 */
	showSeries?: boolean;
	fields: BangumiSeriesField[];
	seriesSelection: BangumiSeriesSelection;
	/** 系列字段里有几项会被覆盖 */
	seriesChanged: number;
	rows: BangumiSeasonProfileRow[];
	summaryText: string;
	/** 主节点已选图片的缩略图地址（顺序即最终顺序） */
	seriesImageUrls?: string[];
	/** 上次提交时下载失败的图片；非空说明提交被拦下 */
	imageFailures?: string[];
}>();

const emit = defineEmits<{
	(e: 'update-series', key: BangumiSeriesField['key'], value: boolean): void;
	(e: 'update-field', index: number, key: BangumiProfileFieldKey, value: boolean): void;
	(e: 'update-entry', index: number, value: boolean): void;
	(e: 'pick-images', nodeKey: string): void;
}>();

/** 是否渲染系列信息分组；未显式传入时按「是系列级」处理，保持既有行为 */
const showSeriesGroup = computed(() => props.showSeries !== false);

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

function onSeriesChange(key: BangumiSeriesField['key'], value: CheckboxValueType) {
	emit('update-series', key, Boolean(value));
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
		margin-top: 2px;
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
 * 图片行：与资料行同一套网格，勾选列留空。
 *
 * 缩略图 32×42（与季卡比例一致）：它只用来确认「选了哪几张、第一张是什么」，
 * 挑选与排序在弹窗里做。`添加 / 修改` 是虚线格子，永远是最后一个。
 */
.image-row {
	align-items: center;
	// 与下面第一行资料留一点缝：图片行的内容更高，贴太紧会让人觉得「标题」是它的附属
	margin-bottom: 4px;
}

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
