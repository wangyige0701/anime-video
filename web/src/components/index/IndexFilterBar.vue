<template>
	<div ref="root" class="filter-bar" :class="{ 'is-collapsed': contentCollapsed }">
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

		<!-- 默认收起，展开与收起都由这个按钮控制：手机上一整块筛选常驻会吃掉小半屏 -->
		<button
			v-if="compact"
			type="button"
			class="collapse-toggle"
			:aria-expanded="!contentCollapsed"
			:aria-label="contentCollapsed ? '展开筛选面板' : '收起筛选面板'"
			:title="contentCollapsed ? '展开筛选面板' : '收起筛选面板'"
			@click="collapsed = !collapsed"
		>
			<el-icon :size="14">
				<ArrowUp v-if="contentCollapsed" />
				<ArrowDown v-else />
			</el-icon>
			<!-- 只在收起态提示「还剩几条筛选在生效」：展开时标签本身就看得到，数字反而挡着箭头 -->
			<span v-if="contentCollapsed && activeCount > 0" class="collapse-badge">{{ activeCount }}</span>
		</button>

		<div v-show="!contentCollapsed" class="content">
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
import { ArrowDown, ArrowUp } from '@element-plus/icons-vue';
import type { SeriesFilterMode, SeriesSortMode } from '@/utils/seriesQuery';
import { useIndexFilterStore } from '@/stores/indexFilter';
import { useCompactLayout } from '@/utils/device';
import { writableSeriesStatus } from '~shared/series-status';
import { seriesTypes } from '~shared/series-types';

/**
 * 首页底部过滤栏。
 *
 * 两种版面是两套形态，不是同一套缩放：
 * - 桌面：一条单行栏，标签只露一行，鼠标悬浮时在栏**上方**浮出完整标签；
 * - 紧凑版面（窄屏 / 触屏）：整条栏自身向上撑开，分段控件一行、标签或时间轴一行，
 *   标签全部铺开（超出的部分在栏内滚动），没有任何浮层。手机屏幕本来就窄，
 *   再叠一层浮在列表和过滤栏之间的面板，层级和触控都会打架。
 *
 * 紧凑版面默认收起，只留第一行的分段控件与展开按钮：一整块筛选常驻会吃掉小半屏，
 * 手机上一进首页就该先看内容。点右侧箭头展开，展开态再点收回。
 */

const filter = useIndexFilterStore();

/** 紧凑版面：窄屏或触屏。只有这里才有「收起 / 展开」，桌面跟随悬停 */
const compact = useCompactLayout();

/** 第二行（标签 / 时间轴）是否收起，紧凑版面的初始值 */
const collapsed = ref(true);

/**
 * 实际是否收起。
 *
 * `collapsed` 只对紧凑版面有意义：桌面没有展开按钮，标签靠悬停浮出，
 * 若把收起态直接套到桌面，`.content` 会被 `v-show` 整个藏掉，PC 上就只剩两个分段控件了。
 */
const contentCollapsed = computed(() => compact.value && collapsed.value);

/** 生效中的筛选条数：标签 + 状态 + 时间范围，收起时用角标提示还有多少在起作用 */
const activeCount = computed(() => filter.types.length + filter.statuses.length + (filter.dateRange ? 1 : 0));

const root = useTemplateRef('root');

/**
 * 把过滤栏的实际高度发布到 `:root`，供全局悬浮件避让。
 *
 * 窄屏下这条栏随标签数量整体撑开（标签多就高、状态少就矮），而「回到顶部」按钮
 * 是 `position: fixed` 的全局浮件，不在这一栏的 DOM 里，拿不到它的尺寸；
 * 在样式里写死一个数字必然随标签数量与视口漂移，所以这里量出来交给 `--filter-sheet-h`。
 */
let sheetObserver: ResizeObserver | undefined;

onMounted(() => {
	const publish = () => {
		document.documentElement.style.setProperty('--filter-sheet-h', `${root.value?.offsetHeight ?? 0}px`);
	};
	sheetObserver = new ResizeObserver(publish);
	if (root.value) {
		sheetObserver.observe(root.value);
	}
	publish();
});

onBeforeUnmount(() => {
	sheetObserver?.disconnect();
	sheetObserver = void 0;
	document.documentElement.style.removeProperty('--filter-sheet-h');
});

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

// 收起 / 展开：只在紧凑版面出现，用方向明确的小按钮，不占用第二行的空间
.collapse-toggle {
	position: relative;
	flex: 0 0 auto;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	width: 30px;
	height: 26px;
	padding: 0;
	color: map.get(token.$theme, 'l-8');
	background-color: rgba(#fff, 0.1);
	border: 1px solid map.get(token.$theme, 'd-4');
	border-radius: 13px;
	cursor: pointer;
	&:active {
		background-color: rgba(#000, 0.16);
	}
}

// 收起态的筛选条数：不起眼但一眼能看出「还有东西生效」
.collapse-badge {
	position: absolute;
	top: -5px;
	right: -5px;
	min-width: 15px;
	height: 15px;
	padding: 0 3px;
	display: flex;
	align-items: center;
	justify-content: center;
	font-size: 0.625rem;
	line-height: 1;
	color: #fff;
	background-color: map.get(token.$theme, 'primary');
	border: 1px solid map.get(token.$theme, 'sidebar-bg');
	border-radius: 8px;
	pointer-events: none;
}

/**
 * 紧凑版面：整条栏向上撑开成一块「筛选面板」。
 *
 * 375 屏里两侧分段控件 + 中间的标签行放不下一行，结果是三段互相挤压：
 * 分段控件被压成小方块、标签只剩头两个。改成两行后，第一行放两个分段控件，
 * 第二行整行留给标签或时间轴，两边都不再抢宽度。
 *
 * 第二行不由栏高决定，而是由内容撑开（标签多就高、状态少就矮），
 * 只有超出 `--filter-content-max` 时才在栏内滚动——所以栏是「整体向上展开」的，
 * 列表让出高度，而不是被一层浮窗盖住。
 *
 * 这里的尺寸变量是过滤栏的唯一真源，标签与时间轴都按它们排。
 */
@include device.mobile {
	.filter-bar {
		--filter-pad-x: 10px;
		--filter-pad-y: 8px;
		// 两行等高：标签要够手指点
		--filter-row-h: 32px;
		--filter-gap: 6px;
		// 标签铺开的极限高度，超过后栏内滚动（26vh 在 812 屏上约五行）
		--filter-content-max: 26vh;

		display: grid;
		grid-template-rows: var(--filter-row-h) auto;
		// 两侧按内容宽度、中间一列吃掉余量：分段控件不会被拉伸变形
		grid-template-columns: auto 1fr auto auto;
		gap: var(--filter-gap) var(--filter-pad-x);
		padding: var(--filter-pad-y) var(--filter-pad-x);

		// 收起后第二行整块消失，行距也要跟着去掉，否则会留一条空缝
		&.is-collapsed {
			grid-template-rows: var(--filter-row-h);
			row-gap: 0;
			// 宽度收到内容为止并居中：收起态只剩三个控件，
			// 撑满整行会变成一条空白横幅，贴左又会显得整条栏歪了
			width: fit-content;
			max-width: 100%;
			margin-inline: auto;
			padding-block: 4px;
		}
	}

	// 必须显式定位：中间的 `.content` 要跨四列，自动放置会把「排序方式」挤到第三行
	.mode-group {
		grid-area: 1 / 1;
	}

	.sort-group {
		grid-area: 1 / 3;
		justify-self: end;
	}

	.collapse-toggle {
		grid-area: 1 / 4;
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
		grid-area: 2 / 1 / 3 / 5;
		height: auto;
		max-height: var(--filter-content-max);
		align-items: flex-start;
		padding-bottom: 0;
		// 标签铺不下时在这里滚，分段控件始终留在原位
		overflow-y: auto;
		overscroll-behavior: contain;
	}

	// 分段控件在窄屏只降字号：内部 padding 由 Element Plus 自己按 small 尺寸算，
	// 覆写它的私有变量既没有官方保证，也会让两侧控件宽度对不上
	.switcher {
		font-size: 0.75rem;
	}
}
</style>
