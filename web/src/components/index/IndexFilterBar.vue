<template>
	<div class="filter-bar">
		<!-- 标签文案说明该分段选择器筛选的是什么，避免只看到「标签/状态/时间」不知含义 -->
		<div class="group mode-group">
			<span class="group-label">筛选方式</span>
			<el-segmented
				class="switcher mode"
				size="small"
				:model-value="filter.mode"
				:options="modeOptions"
				@change="onModeChange"
			/>
		</div>

		<div class="content">
			<IndexFilterOptions
				v-if="filter.mode === 'types'"
				:options="typeOptions"
				:model-value="filter.types"
				@update:model-value="filter.setTypes"
			/>
			<IndexFilterOptions
				v-else-if="filter.mode === 'status'"
				:options="statusOptions"
				:model-value="filter.statuses"
				@update:model-value="filter.setStatuses"
			/>
			<IndexFilterDate v-else />
		</div>

		<div class="group sort-group">
			<span class="group-label">排序方式</span>
			<el-segmented
				class="switcher sort"
				size="small"
				:model-value="filter.sortMode"
				:options="sortOptions"
				@change="onSortChange"
			/>
		</div>
	</div>
</template>

<script setup lang="ts">
import type { SeriesFilterMode, SeriesSortMode } from '@/utils/seriesQuery';
import { useIndexFilterStore } from '@/stores/indexFilter';
import { writableSeriesStatus } from '~shared/series-status';
import { seriesTypes } from '~shared/series-types';

/**
 * 首页底部过滤栏。
 *
 * 固定占据列表底部预留的高度，过滤组件在内容区展开（向上浮出），
 * 因此切换过滤方式、选中标签、展开时间轴都不会改变视频列表区域的高度与位置。
 */

const filter = useIndexFilterStore();

const modeOptions: Array<{ label: string; value: SeriesFilterMode }> = [
	{ label: '标签', value: 'types' },
	{ label: '状态', value: 'status' },
	{ label: '时间', value: 'date' },
];

const sortOptions: Array<{ label: string; value: SeriesSortMode }> = [
	{ label: '上线时间', value: 'date' },
	{ label: '名称', value: 'name' },
];

/** 标签过滤的可选项来自共享类型枚举 */
const typeOptions = seriesTypes;

/** 状态过滤排除「全部」这一非状态项 */
const statusOptions = writableSeriesStatus;

function onModeChange(value: string | number | boolean) {
	filter.setMode(value as SeriesFilterMode);
}

function onSortChange(value: string | number | boolean) {
	filter.setSortMode(value as SeriesSortMode);
}
</script>

<style scoped lang="scss">
@use '@/scss/mixin/device.scss' as device;
@use 'sass:map';
@use '@/scss/token.scss' as token;

.filter-bar {
	height: 100%;
	display: flex;
	flex-direction: row;
	flex-wrap: nowrap;
	align-items: center;
	gap: 12px;
	padding: 6px 12px;
	background-color: map.get(token.$theme, 'sidebar-bg');
	border-radius: 10px;
	box-shadow: 0 0 0 1px map.get(token.$theme, 'd-3');
	// 过滤栏浮在列表之上，模糊底下的内容避免文字与卡片互相干扰
	backdrop-filter: blur(5px);
}

.group {
	flex: 0 0 auto;
	display: flex;
	flex-direction: column;
	gap: 3px;
}

.group-label {
	font-size: 0.6875rem;
	line-height: 1;
	padding-left: 2px;
	color: map.get(token.$theme, 'l-6');
}

.content {
	flex: 1;
	min-width: 0;
	height: 100%;
	display: flex;
	flex-direction: row;
	align-items: flex-end;
	// 与两侧分段控件底边对齐，避免标签行比分段按钮低一截
	padding-bottom: 4px;
}

.switcher {
	flex: 0 0 auto;
}

/**
 * 窄屏：从「一行三段」改成「两行」。
 *
 * 375 屏里两侧分段控件 + 中间的标签行放不下一行，结果是三段互相挤压：
 * 分段控件被压成小方块、标签只剩头两个。改成两行后，第一行放两个分段控件，
 * 第二行整行留给标签或时间轴，两边都不再抢宽度。
 */
@include device.mobile {
	.filter-bar {
		display: grid;
		grid-template-rows: auto 1fr;
		grid-template-columns: 1fr auto;
		gap: 6px 10px;
		padding: 8px 10px;
	}

	// 必须显式定位：中间的 `.content` 要跨两列，自动放置会把「排序方式」挤到第三行
	.mode-group {
		grid-area: 1 / 1;
	}

	.sort-group {
		grid-area: 1 / 2;
		justify-self: end;
	}

	.group {
		flex-direction: row;
		align-items: center;
		gap: 6px;
	}

	// 窄屏没有余量放标签文案，分段项本身已经说明了筛选维度
	.group-label {
		display: none;
	}

	.content {
		grid-area: 2 / 1 / 3 / 3;
		align-items: center;
		padding-bottom: 0;
	}

	// 分段控件在窄屏只降字号：内部 padding 由 Element Plus 自己按 small 尺寸算，
	// 覆写它的私有变量既没有官方保证，也会让两侧控件宽度对不上
	.switcher {
		font-size: 0.75rem;
	}
}
</style>
