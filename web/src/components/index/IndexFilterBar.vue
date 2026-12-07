<template>
	<div ref="root" class="filter-bar" :class="{ 'is-collapsed': contentCollapsed }">
		<!--
			上排是控制条：展示方式 / 筛选方式 / 排序方式，各带一个小标签；
			下排是当前筛选方式的选项（标签组或时间轴），整行铺开。
			两段式让标签组能拿到整行宽度——挤在控件同一行时只能裁掉大半，
			还给列表留出高度：条高由两排内容决定，不写死。
		-->
		<div v-if="!compact" class="bar-top">
			<div class="group display-group">
				<span class="group-label">展示</span>
				<el-segmented
					class="switcher display"
					size="small"
					:model-value="filter.displayMode"
					:options="displayOptions"
					@change="onDisplayChange"
				/>
			</div>

			<span class="separator" aria-hidden="true"></span>

			<!-- 组标签说明这个分段选择器在筛什么，避免只看到「标签/状态/时间」不知含义 -->
			<div class="group mode-group">
				<span class="group-label">筛选</span>
				<el-segmented
					class="switcher mode"
					size="small"
					:model-value="filter.mode"
					:options="modeOptions"
					@change="onModeChange"
				/>
			</div>

			<!-- 左侧是「看哪些单位 / 筛什么」，排序属于「怎么排」，靠右放 -->
			<span class="spacer" aria-hidden="true"></span>

			<div class="group sort-group">
				<span class="group-label">排序</span>
				<el-segmented
					class="switcher sort"
					size="small"
					:model-value="filter.sortMode"
					:options="sortOptions"
					@change="onSortChange"
				/>
			</div>
		</div>

		<!--
			紧凑版面：三个开关压成一行「分段条」，选项**全部直接可见**、点一下即选中。
			下拉菜单与「点一下切下一个」都试过：前者每次多一步而且遮住列表，
			后者看不到还有哪些可选。三组之间用竖线分隔，避免被读成同一组选项。
		-->
		<div v-else class="bar-compact">
			<div v-for="group in compactGroups" :key="group.key" class="seg-group">
				<button
					v-for="item in group.options"
					:key="item.value"
					type="button"
					class="seg-item"
					:class="{ 'is-active': item.value === group.current }"
					:aria-pressed="item.value === group.current"
					:title="`${group.label}：${item.title ?? item.label}`"
					@click="group.apply(item.value)"
				>
					{{ item.label }}
				</button>
			</div>

			<span class="compact-spacer" aria-hidden="true"></span>

			<!-- 展开与收起都由这个按钮控制：标签与时间轴整块铺开会吃掉小半屏 -->
			<button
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
		</div>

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
	</div>
</template>

<script setup lang="ts">
import { ArrowDown, ArrowUp } from '@element-plus/icons-vue';
import type { SeriesFilterMode, SeriesSortMode } from '@/utils/seriesQuery';
import type { IndexDisplayMode } from '@/utils/entries';
import { useIndexFilterStore } from '@/stores/indexFilter';
import { useCompactLayout } from '@/utils/device';
import { writableSeriesStatus } from '~shared/series-status';
import { seriesTypes } from '~shared/series-types';

/**
 * 首页底部过滤栏。
 *
 * 两种版面是两套形态，不是同一套缩放：
 * - 桌面：三列。左列「筛选方式」，中间是标签 / 状态 / 时间轴，右列「展示方式」与「排序方式」
 *   上下两行——前两者决定「看哪些单位」，后者决定「怎么排」，同属列表呈现，放一列更连贯。
 * - 紧凑版面（窄屏 / 触屏）：整条栏自身向上撑开。第一行是「展示方式 + 排序方式 + 展开按钮」，
 *   第二行是「筛选方式 + 标签或时间轴」。展示方式留在第一行是刻意的：收起态只剩第一行，
 *   而切换按系列 / 按季是用户最可能反复动的开关，不该被收进面板里。
 *
 * 紧凑版面默认收起，只留第一行：一整块筛选常驻会吃掉小半屏，手机上一进首页就该先看内容。
 * 点右侧箭头展开，展开态再点收回。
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
 *
 * 桌面两行版式后这条栏不再是固定 62px，同样是量出来更稳。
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

/** 展示方式：按系列一条卡，或每季一条卡 */
const displayOptions: Array<{ label: string; value: IndexDisplayMode }> = [
	{ label: '按系列', value: 'series' },
	{ label: '按季', value: 'season' },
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

function onDisplayChange(value: string | number | boolean) {
	filter.setDisplayMode(value as IndexDisplayMode);
}

/**
 * 紧凑版面的三组开关。
 *
 * 每组是一个小分段控件，选项**全部直接可见**、点一下即选中：
 * 下拉菜单每次多一步且会遮住列表，逐次循环切换则看不出还有哪些可选，两种都试过。
 * 窄屏放不下完整文案，所以每个选项收成两个字（系列 / 按季、标签 / 状态 / 时间、上线 / 名称），
 * 完整说明放在 `title` 里；三段之间用竖线分隔，避免被读成同一组选项。
 */
const compactGroups = computed(() => {
	const displayShort: Array<{ label: string; value: string; title?: string }> = [
		{ label: '系列', value: 'series', title: '按系列' },
		{ label: '按季', value: 'season' },
	];
	const sortShort: Array<{ label: string; value: string; title?: string }> = [
		{ label: '上线', value: 'date', title: '按上线时间' },
		{ label: '名称', value: 'name', title: '按名称' },
	];
	return [
		{
			key: 'display',
			label: '展示',
			current: filter.displayMode as string,
			options: displayShort,
			apply: (value: string) => filter.setDisplayMode(value as IndexDisplayMode),
		},
		{
			key: 'mode',
			label: '筛选',
			current: filter.mode as string,
			options: modeOptions.map((item) => ({
				label: item.label,
				value: item.value as string,
			})) as Array<{ label: string; value: string; title?: string }>,
			apply: (value: string) => filter.setMode(value as SeriesFilterMode),
		},
		{
			key: 'sort',
			label: '排序',
			current: filter.sortMode as string,
			options: sortShort,
			apply: (value: string) => filter.setSortMode(value as SeriesSortMode),
		},
	];
});
</script>

<style scoped lang="scss">
@use '@/scss/mixin/device.scss' as device;
@use 'sass:map';
@use '@/scss/token.scss' as token;

/**
 * 桌面：两段式工具条。
 *
 * - 上排：展示 / 筛选 / 排序三组「小标签 + 分段控件」，排序靠右；
 * - 下排：当前筛选方式的选项（标签组或时间轴），整行铺开。
 *
 * 这样排的原因：三组控件 + 一长排标签挤在同一行时，标签组只能露出十二三个然后被裁掉，
 * 而裁切处的渐隐在浅紫底上并不明显，看起来像「断了半截」；分层后标签组拿到整行宽度，
 * 17 个类型一次排得下，控件之间也不必再互相让位。
 *
 * 宽度由 `views/index.vue` 的 `.filter` 向两侧铺开（比列表宽一截），
 * 这里只管内部间距，不写死高度——展开时间轴或标签换行时条高自然变大。
 */
.filter-bar {
	display: flex;
	flex-direction: column;
	gap: 7px;
	// 悬浮工具条：四周留白由 `views/index.vue` 的定位给出，这里只管内部节奏
	padding: 8px 18px 9px;
	background-color: map.get(token.$theme, 'sidebar-bg');
	border-radius: 12px;
	// 四边一圈细描边 + 向下的柔投影：卡片会从下面滚过，需要明确「这是一块浮起来的控制面板」
	box-shadow:
		0 0 0 1px map.get(token.$theme, 'd-4'),
		0 12px 30px rgba(#000, 0.32);
	// 过滤栏浮在列表之上，模糊底下的内容避免文字与卡片互相干扰
	backdrop-filter: blur(5px);
}

.bar-top {
	display: flex;
	flex-direction: row;
	flex-wrap: nowrap;
	align-items: center;
	gap: 12px;
	min-height: 26px;
}

.group {
	flex: 0 0 auto;
	display: flex;
	flex-direction: row;
	align-items: center;
	gap: 8px;
}

.group-label {
	font-size: 0.75rem;
	line-height: 1;
	white-space: nowrap;
	// 分组标签是「说明」而不是「内容」：取次要文字色，亮于纯背景又明显低于控件文字，
	// 五套主题下都不用单独调（`l-6` 在浅紫底上几乎看不见）
	color: token.$text-color-secondary;
}

// 分组分隔线：只做结构提示，不参与视觉竞争
.separator {
	flex: 0 0 auto;
	width: 1px;
	height: 16px;
	background-color: map.get(token.$theme, 'd-5');
}

// 把排序推到右端：左边是「看什么 / 筛什么」，右边是「怎么排」
.spacer {
	flex: 1 1 auto;
	min-width: 12px;
}

.content {
	width: 100%;
	min-width: 0;
	display: flex;
	flex-direction: row;
	align-items: center;
}

/**
 * 控制带与内容带之间的分隔线。
 *
 * 两段只差 7px 间距时，标签组看起来像控制带的延伸；一条 1px 细线 + 再加一点间距，
 * 才读得出「上面是开关，下面是这个开关的选项」。内容收起时不画，避免悬空的线。
 */
.filter-bar:not(.is-collapsed) .bar-top,
.filter-bar:not(.is-collapsed) .bar-compact {
	padding-bottom: 8px;
	border-bottom: 1px solid rgba(#fff, 0.16);
}

.switcher {
	flex: 0 0 auto;
}

// 收起 / 展开：只在紧凑版面出现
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
 * 紧凑版面：窄屏放不下三组控件，上排改成两行小网格。
 *
 * - 第一行「展示 + 排序」、第二行「筛选 + 展开按钮」：**三个开关在收起态也都能直接点**。
 *   曾经把筛选折进面板，结果是手机上要先展开才能换筛选维度，而换维度本身是高频操作；
 *   两行三组控件约 77px，比「一行控件 + 一整块标签面板」省得多。
 * - 筛选与内容**不并排**：375 屏并排只剩 187px，时间轴会被挤到看不清刻度。
 *   展开箭头挨着筛选，语义上就是「展开这一维度的选项」。
 * - 内容作为第三段整行铺开，收起时整段隐藏，条高由内容决定。
 */
@include device.mobile {
	.filter-bar {
		--filter-row-h: 30px;
		--filter-gap: 6px;
		--filter-pad-x: 10px;
		--filter-pad-y: 6px;
		// 内容铺开的极限高度，超过后在栏内滚动（24vh 在 812 屏上约五行）
		--filter-content-max: 24vh;

		gap: var(--filter-gap);
		padding: var(--filter-pad-y) var(--filter-pad-x);
		// 窄屏是贴在标签栏上方的一条栏，圆角收一档，避免 375 屏上显得过圆
		border-radius: 10px;
	}

	/**
	 * 紧凑版面的开关行：三组小分段控件，选项全部直接可见。
	 *
	 * 行高 26px、整条收起态约 40px：三组都要显示选项，客单价只能靠「两个字 + 紧凑分段」
	 * 压出来——375 屏可用宽度 315px，三个完整分段控件（约 400px）放不下一行，
	 * 分两行又要 86px，会把列表压掉一行半（这版之前就踩过）。
	 */
	.bar-compact {
		display: flex;
		flex-direction: row;
		align-items: center;
		gap: 5px;
		width: 100%;
	}

	.compact-spacer {
		flex: 1 1 auto;
		min-width: 4px;
	}

	.seg-group {
		display: flex;
		flex-direction: row;
		align-items: center;
		gap: 1px;
		flex: 0 0 auto;
		padding: 2px;
		border-radius: 8px;
		// 内凹的深色轨道 + 内侧亮描边：让「这一组是一个控件」立得住。
		// 只用 `rgba(#fff, .08)` 时轨道几乎透明，未选中项看起来就是浮在栏上的几粒文字
		background-color: rgba(#000, 0.34);
		box-shadow: inset 0 0 0 1px rgba(#fff, 0.14);
	}

	// 组间竖线：三组选项并排时，没有分隔很容易被读成同一组
	.seg-group + .seg-group {
		position: relative;
		margin-left: 4px;

		&::before {
			content: '';
			position: absolute;
			left: -5px;
			top: 50%;
			width: 1px;
			height: 14px;
			transform: translateY(-50%);
			background-color: map.get(token.$theme, 'd-4');
		}
	}

	.seg-item {
		height: 24px;
		padding: 0 6px;
		border: 0;
		border-radius: 6px;
		// 显式 flex 居中：按钮默认对齐方式在各浏览器略有差异，这里钉死水平和垂直
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-family: inherit;
		font-size: 0.6875rem;
		// 1.2 倍行高：`line-height: 1` 时行盒比字形矮，flex 居中后文字仍会偏上 0.5px
		line-height: 1.2;
		white-space: nowrap;
		// 未选中项用最亮的正文色：深色轨道上再压一档就发灰，看不清有哪几个选项
		color: map.get(token.$theme, 'l-9');
		background-color: transparent;
		cursor: pointer;
		transition:
			background-color 0.15s ease,
			color 0.15s ease;

		// 选中态用主题色实底 + 白字 + 一点外投影，和轨道里的未选中项拉开层次，
		// 五套主题下都由 `--theme` 派生，不写死具体色值
		&.is-active {
			color: #fff;
			background-color: var(--theme);
			font-weight: 600;
			box-shadow:
				inset 0 0 0 1px rgba(#fff, 0.3),
				0 1px 3px rgba(#000, 0.32);
		}

		&:active {
			background-color: rgba(#000, 0.18);
		}
	}

	.content {
		height: auto;
		max-height: var(--filter-content-max);
		align-items: flex-start;
		// 内容铺不下时在这里滚，开关行始终留在原位
		overflow-y: auto;
		overscroll-behavior: contain;
		// 底沿压一条暗边：最后一行被裁掉一半时能看出「下面还有」，而不是像排版出错
		box-shadow: inset 0 -14px 14px -14px rgba(#000, 0.5);
	}

	// 分组标签、分隔线与弹性空白都只在桌面版式里存在
	.group-label,
	.separator {
		display: none;
	}
}
</style>
