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
			<!--
				三组开关放进独立的横向滚动区：窄屏上「三组 + 展开按钮」的固有宽度约 290px，
				320–360 宽的机型放不下时，之前是整行溢出、展开按钮被切在栏外。
				现在只有这一段滚动，展开按钮始终钉在行尾；能滚的方向会给一个小箭头提示。
			-->
			<div class="seg-area">
				<div ref="segScroll" class="seg-scroll" @scroll.passive="updateScrollHints">
					<div class="seg-track">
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
					</div>
				</div>

				<!-- 两端滚动提示：只在对应方向还有内容时出现，点一下滚一屏 -->
				<button
					v-show="status.canScrollLeft"
					type="button"
					class="scroll-hint is-left"
					aria-label="向左查看更多筛选"
					title="向左查看更多筛选"
					@click="scrollSegments(-1)"
				>
					<el-icon :size="12"><ArrowLeft /></el-icon>
				</button>
				<button
					v-show="status.canScrollRight"
					type="button"
					class="scroll-hint is-right"
					aria-label="向右查看更多筛选"
					title="向右查看更多筛选"
					@click="scrollSegments(1)"
				>
					<el-icon :size="12"><ArrowRight /></el-icon>
				</button>
			</div>

			<!-- 展开与收起都由这个按钮控制：标签与时间轴整块铺开会吃掉小半屏 -->
			<button
				type="button"
				class="collapse-toggle"
				:aria-expanded="!contentCollapsed"
				:aria-label="contentCollapsed ? '展开筛选面板' : '收起筛选面板'"
				:title="contentCollapsed ? '展开筛选面板' : '收起筛选面板'"
				@click="status.toggleCollapsed()"
			>
				<el-icon :size="14">
					<ArrowUp v-if="contentCollapsed" />
					<ArrowDown v-else />
				</el-icon>
				<!-- 只在收起态提示「还剩几条筛选在生效」：展开时标签本身就看得到，数字反而挡着箭头 -->
				<span v-if="contentCollapsed && activeCount > 0" class="collapse-badge">{{ activeCount }}</span>
			</button>
		</div>

		<!--
			内容带：窄屏铺不下时在栏内滚动。滚动交给 `el-scrollbar`（原生条在 Windows 上是
			带箭头的灰轨道，与深色栏完全不搭）；`max-height` 由窄屏块里的 `--filter-content-max` 给，
			桌面没有这条变量，`var()` 失效即退回 `none`（不限高——但不等于不裁剪，
			时间模式还要靠 `.is-date` 放开 overflow 才能让浮出的面板不被这条带子切掉）。
		-->
		<el-scrollbar
			v-show="!contentCollapsed"
			class="content"
			:class="{ 'is-date': filter.mode === 'date' }"
			max-height="var(--filter-content-max)"
		>
			<div class="content-inner">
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
		</el-scrollbar>
	</div>
</template>

<script setup lang="ts">
import { onActivated, onBeforeUnmount, onDeactivated, onMounted } from 'vue';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from '@element-plus/icons-vue';
import type { SeriesFilterMode, SeriesSortMode } from '@/utils/seriesQuery';
import type { IndexDisplayMode } from '@/utils/entries';
import { useIndexFilterStore } from '@/stores/indexFilter';
import { useCompactLayout } from '@/utils/device';
import { writableSeriesStatus } from '~shared/series-status';
import { seriesTypes } from '~shared/series-types';

/**
 * 首页底部工具条。
 *
 * 两种版面是两套形态，不是同一套缩放：
 * - 桌面（`.bar-top` + `.content`）：上段是「展示 / 筛选 / 排序」三组小标签 + 分段控件（排序靠右），
 *   下段是当前筛选方式的选项（标签组或时间轴）整行铺开，两段之间一条细线。
 * - 紧凑版面（`.bar-compact` + `.content`）：上段是三组小分段控件（选项全部直接可见、点一下即选中），
 *   下段是可收起的内容段，默认收起——一整块筛选常驻会吃掉小半屏。
 *
 * 两段式而不是把所有控件挤成一行：三组控件加一长排标签需要约 1500px，1440 屏放不下，
 * 裁切处的渐隐在浅紫底上又不明显，看起来像「断了半截」。
 */

const filter = useIndexFilterStore();

/** 紧凑版面：窄屏或触屏。只有这里才有「收起 / 展开」，桌面跟随悬停 */
const compact = useCompactLayout();

/** 第二行（标签 / 时间轴）是否收起，紧凑版面的初始值 */
const status = useVueStatusRef(['collapsed', true] as const, 'canScrollLeft', 'canScrollRight');

/**
 * 实际是否收起。
 *
 * `collapsed` 只对紧凑版面有意义：桌面没有展开按钮，标签靠悬停浮出，
 * 若把收起态直接套到桌面，`.content` 会被 `v-show` 整个藏掉，PC 上就只剩两个分段控件了。
 */
const contentCollapsed = computed(() => compact.value && status.collapsed);

/** 生效中的筛选条数：标签 + 状态 + 时间范围，收起时用角标提示还有多少在起作用 */
const activeCount = computed(() => filter.types.length + filter.statuses.length + (filter.dateRange ? 1 : 0));

const root = useTemplateRef('root');

/**
 * 开关行的滚动容器。
 *
 * 三组开关的固有宽度约 290px，加上展开按钮后，320–360 宽的机型放不下。
 * 之前整行溢出，展开按钮被切在栏外（截图里只露出半个圆）；现在只让这一段滚动，
 * 展开按钮留在行尾不动。
 */
const segScroll = useTemplateRef('segScroll');

/** 左右是否还有隐藏内容：决定两端提示箭头是否出现 */

/**
 * 刷新滚动提示。
 *
 * 用 1px 容差而不是严格相等：窄屏上每组开关宽度是小数（33.6px 之类），
 * `scrollLeft` 会停在 0.5，`scrollWidth - clientWidth` 也会差零点几，
 * 严格判等会让「已经滚到头」仍亮着箭头。
 */
function updateScrollHints() {
	const el = segScroll.value;
	if (!el) {
		status.offCanScrollLeft();
		status.offCanScrollRight();
		return;
	}
	if (el.scrollLeft > 1) {
		status.onCanScrollLeft();
	} else {
		status.offCanScrollLeft();
	}
	if (el.scrollLeft + el.clientWidth < el.scrollWidth - 1) {
		status.onCanScrollRight();
	} else {
		status.offCanScrollRight();
	}
}

/** 提示箭头点击：滚一屏的六成，保留一点上下文，比整屏跳过去更容易接上 */
function scrollSegments(direction: -1 | 1) {
	const el = segScroll.value;
	if (!el) {
		return;
	}
	el.scrollBy({ left: direction * Math.max(72, el.clientWidth * 0.6), behavior: 'smooth' });
}

/**
 * 滚动区只在紧凑版面渲染，宽度还会随断点与屏幕旋转变化：
 * 每次进入紧凑版面重新挂观察器，用元素自身的尺寸变化触发重算。
 */
let segObserver: ResizeObserver | undefined;

function watchSegmentOverflow() {
	segObserver?.disconnect();
	segObserver = void 0;
	const el = segScroll.value;
	if (el) {
		segObserver = new ResizeObserver(updateScrollHints);
		segObserver.observe(el);
	}
	updateScrollHints();
}

onMounted(() => void nextTick(watchSegmentOverflow));
watch(compact, () => void nextTick(watchSegmentOverflow));
onBeforeUnmount(() => {
	segObserver?.disconnect();
	segObserver = void 0;
});

/**
 * 把过滤栏的实际高度发布到 `:root`，供全局悬浮件避让。
 *
 * 窄屏下这条栏随标签数量整体撑开（标签多就高、状态少就矮），而「回到顶部」按钮
 * 是 `position: fixed` 的全局浮件，不在这一栏的 DOM 里，拿不到它的尺寸；
 * 在样式里写死一个数字必然随标签数量与视口漂移，所以这里量出来交给 `--filter-sheet-h`。
 *
 * 桌面改成悬浮两段式后条高更不固定（87px 上下），同样是量出来更稳。
 */
let sheetObserver: ResizeObserver | undefined;

function publishSheetHeight() {
	document.documentElement.style.setProperty('--filter-sheet-h', `${root.value?.offsetHeight ?? 0}px`);
}

/** 只在首页处于激活态时测量并发布：挂起态的 DOM 已移出文档，继续观察会量出 0px */
function startSheetPublish() {
	sheetObserver?.disconnect();
	sheetObserver = new ResizeObserver(publishSheetHeight);
	if (root.value) {
		sheetObserver.observe(root.value);
	}
	publishSheetHeight();
}

function stopSheetPublish() {
	sheetObserver?.disconnect();
	sheetObserver = void 0;
	// 首页被 keep-alive 挂起后 DOM 移出文档，height 会变成 0；变量留在 :root 上会把
	// 详情页等其它页面的悬浮工具拖到底部，与页面自己的「全部关闭」按钮重叠。
	document.documentElement.style.removeProperty('--filter-sheet-h');
}

onMounted(startSheetPublish);
// 首次挂载两者都会触发：观察器已存在时只重新测一次高度
onActivated(() => {
	if (!sheetObserver) {
		startSheetPublish();
		return;
	}
	publishSheetHeight();
});
onDeactivated(stopSheetPublish);
onBeforeUnmount(stopSheetPublish);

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

/** 紧凑开关的单个选项；`title` 是完整说明（选项本身只放得下两个字） */
interface CompactOption {
	label: string;
	value: string;
	title?: string;
}

/** 紧凑版面的一组开关：一个标签、一组选项、当前值，以及选中后的落点 */
interface CompactGroup {
	key: string;
	label: string;
	current: string;
	options: CompactOption[];
	apply: (value: string) => void;
}

/**
 * 紧凑版面的三组开关。
 *
 * 每组是一个小分段控件，选项**全部直接可见**、点一下即选中：
 * 下拉菜单每次多一步且会遮住列表，逐次循环切换则看不出还有哪些可选，两种都试过。
 * 窄屏放不下完整文案，所以每个选项收成两个字（系列 / 按季、标签 / 状态 / 时间、上线 / 名称），
 * 完整说明放在 `title` 里；三段之间用竖线分隔，避免被读成同一组选项。
 */
const compactGroups = computed<CompactGroup[]>(() => [
	{
		key: 'display',
		label: '展示',
		current: filter.displayMode,
		options: [
			{ label: '系列', value: 'series', title: '按系列' },
			{ label: '按季', value: 'season' },
		],
		apply: (value) => filter.setDisplayMode(value as IndexDisplayMode),
	},
	{
		key: 'mode',
		label: '筛选',
		current: filter.mode,
		options: modeOptions.map((item) => ({ label: item.label, value: item.value })),
		apply: (value) => filter.setMode(value as SeriesFilterMode),
	},
	{
		key: 'sort',
		label: '排序',
		current: filter.sortMode,
		options: [
			{ label: '上线', value: 'date', title: '按上线时间' },
			{ label: '名称', value: 'name', title: '按名称' },
		],
		apply: (value) => filter.setSortMode(value as SeriesSortMode),
	},
]);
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

/**
 * 内容带。
 *
 * 外层是 `el-scrollbar`（只管滚动与条子），排版在 `.content-inner` 上：
 * 横排一行、垂直居中。窄屏下内容会超出 `--filter-content-max`，两侧留 8px 给覆盖式滑块。
 */
.content {
	width: 100%;
	min-width: 0;

	// 窄屏在栏内滚动时不要把页面一起带走（滚动容器是内层 wrap，`overscroll-behavior` 得写在它上面）
	:deep(.el-scrollbar__wrap) {
		overscroll-behavior: contain;
	}

	/**
	 * 时间轴的宿主必须放开 overflow。
	 *
	 * 刻度面板是「绝对定位向上浮出 112px」，而 `el-scrollbar` 的根与 wrap 恒为 hidden / auto，
	 * 会把面板裁成内容带那 26px——表现为只剩刻度上半截、月份数字贴着条顶。
	 * 只对时间模式放开：标签 / 状态模式仍然靠这一层横向滚动，放开会让溢出的选项冲出栏外。
	 */
	&.is-date {
		overflow: visible;

		:deep(.el-scrollbar__wrap) {
			overflow: visible;
		}
	}
}

.content-inner {
	display: flex;
	flex-direction: row;
	align-items: center;
	min-width: 0;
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
 * 紧凑版面：一条 40px 的分段条 + 可收起的内容段。
 *
 * 三组分段控件必须在一行里全部露出选项（用户明确要求收起态也能直接选），
 * 完整文案放不下，所以选项收成两个字；组与组之间用竖线分隔，避免被读成同一组。
 * 内容段在下面整行铺开，收起时由 `v-show` 隐藏，条高由内容决定。
 */
@include device.mobile {
	.filter-bar {
		// 标签组里每个选项的最小高度（`IndexFilterOptions` 的 `.option` 读它）
		--filter-row-h: 30px;
		--filter-gap: 6px;
		// 横向内边距收窄到 8px：这一条栏在窄屏上寸土寸金，省下的 4px 直接给开关行
		--filter-pad-x: 8px;
		--filter-pad-y: 6px;
		// 内容铺开的极限高度，超过后在栏内滚动（24vh 在 812 屏上约五行）
		--filter-content-max: 24vh;

		gap: var(--filter-gap);
		padding: var(--filter-pad-y) var(--filter-pad-x);
		// 窄屏是贴在标签栏上方的一条栏，圆角收一档，避免 375 屏上显得过圆
		border-radius: 10px;
	}

	/**
	 * 窄屏回到「可裁剪 + 可滚动」：内容用 `max-height` 限制在 `24vh`，
	 * 超出时在栏内滚动（`el-scrollbar` 的 wrap 拿回 auto），而不是撑出栏外。
	 * 时间轴在这里是文档流里的常驻块，不靠浮出，所以裁剪不会切掉面板。
	 */
	.content,
	.content.is-date {
		overflow: hidden;

		:deep(.el-scrollbar__wrap) {
			overflow: auto;
		}
	}

	/**
	 * 时间模式下内容带的下限。
	 *
	 * 时间轴是固定 132px 的整块，`24vh` 在矮屏（横屏 500px 高只剩 120px）会把最下面的
	 * 月份数字切掉一截，还得在栏内滚一下才看得全。下限抬到面板高度，最多让栏高多十几像素；
	 * 标签 / 状态模式不改，它们本来就很少超过 24vh。
	 */
	.content.is-date {
		--filter-content-max: max(24vh, 136px);
	}

	/**
	 * 紧凑版面的开关行：三组小分段控件，选项全部直接可见。
	 *
	 * 每项 24px、轨道 28px、整条收起态 40px。三组加展开按钮约 290px：
	 * 375 屏勉强放得下，320–360 屏放不下，因此开关区允许横向滚动（见 `.seg-scroll`），
	 * 而不是把展开按钮挤出栏外；分成两行要 86px，会把列表压掉一行半，不做。
	 */
	.bar-compact {
		display: flex;
		flex-direction: row;
		align-items: center;
		gap: 4px;
		width: 100%;
	}

	/**
	 * 开关行：左侧滚动区 + 行尾展开按钮。
	 *
	 * 三组开关固有宽度约 290px，320–360 宽的机型放不下，之前整行溢出、展开按钮
	 * 被切在栏外。改成「只有开关区滚动」后，展开按钮始终留在视野内。
	 */
	.seg-area {
		position: relative;
		display: flex;
		flex: 1 1 auto;
		min-width: 0;
	}

	.seg-scroll {
		flex: 1 1 auto;
		min-width: 0;
		overflow-x: auto;
		overflow-y: hidden;
		// 滚到头时不要把页面或上层横滑一起带走
		overscroll-behavior-x: contain;
		// 原生条在深色栏上是一条灰带、还会吃掉几像素高度；提示交给两端箭头
		scrollbar-width: none;
		-ms-overflow-style: none;

		&::-webkit-scrollbar {
			display: none;
		}
	}

	// `max-content` 让各组按自身宽度排开、不被 flex 压扁；内容不足时右侧自然留白
	.seg-track {
		display: flex;
		flex-direction: row;
		align-items: center;
		gap: 5px;
		width: max-content;
	}

	/**
	 * 两端滚动提示。
	 *
	 * 不用「小圆点压字」：16px 的实底圆会把旁边那个选项的首字整个盖住（320 屏上
	 * 「按季」被挡成半截）。改成一条 22px 的**边缘渐隐带 + 里面一个小箭头**——
	 * 渐隐用 `sidebar-bg`（与 `IndexFilterOptions` 的右沿渐隐同一手法），
	 * 只是把边缘内容淡出，既提示「这边还有」，也不硬遮。
	 * 绝对定位、不占布局宽度，否则提示一出现又把内容挤窄。
	 */
	.scroll-hint {
		position: absolute;
		top: 0;
		bottom: 0;
		z-index: 2;
		display: inline-flex;
		align-items: center;
		width: 26px;
		padding: 0;
		color: map.get(token.$theme, 'l-9');
		background: none;
		border: 0;
		cursor: pointer;

		// 箭头落在这条渐隐带的内侧：那里的内容已经淡掉大半，不会与文字硬碰；
		// 投影只为把箭头从选中项的紫色实底上「抬」起来
		.el-icon {
			filter: drop-shadow(0 1px 2px rgba(#000, 0.55));
		}

		&.is-left {
			left: 0;
			justify-content: flex-start;
			padding-left: 4px;
			background: linear-gradient(90deg, #{map.get(token.$theme, 'sidebar-bg')}, transparent);
		}

		&.is-right {
			right: 0;
			justify-content: flex-end;
			padding-right: 4px;
			background: linear-gradient(270deg, #{map.get(token.$theme, 'sidebar-bg')}, transparent);
		}

		&:active {
			opacity: 0.72;
		}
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

	.content-inner {
		align-items: flex-start;
		// 只有在窄屏才会滚动，所以让位只写在这里：桌面单行铺开时不该因为 8px 而挤掉一个标签
		padding-right: 8px;
		// 底沿压一条暗边：最后一行被裁掉一半时能看出「下面还有」，而不是像排版出错
		box-shadow: inset 0 -14px 14px -14px rgba(#000, 0.5);
	}
}
</style>
