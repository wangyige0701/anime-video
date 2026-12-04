<template>
	<div ref="gridRef" class="series-grid" @click.capture="onClickCapture">
		<!-- 卡片本身与首页、搜索结果完全同一套组件，收藏页只额外挂一个拖动排序 -->
		<SeriesCard
			v-for="series in items"
			:key="series.id"
			:series="series"
			:removable="props.removable"
			:remove-title="props.removeTitle"
			:selectable="props.selectable"
			:selected="props.selectedIds.includes(series.id)"
			@remove="emit('remove', $event)"
			@select="emit('select', $event)"
		/>
	</div>
</template>

<script setup lang="ts">
import type { Series } from '@/data/series';
import { useDraggable } from 'vue-draggable-plus';

/**
 * 系列卡片网格（收藏、历史共用）。
 *
 * 只负责三件事：栅格布局、把卡片列表渲染出来、可选的手动排序。
 * 顺序的持久化不在这里做——排序结果通过 `reorder` 交给页面，由 store 落盘，
 * 组件本身不持有任何存储或业务状态。
 */
const props = withDefaults(
	defineProps<{
		/** 要展示的系列，顺序即展示顺序 */
		series: Series[];
		/** 是否允许拖动调整顺序；历史按浏览时间排序，不开启 */
		sortable?: boolean;
		/** 是否显示卡片上的移除按钮（收藏页取消收藏、历史页删除记录） */
		removable?: boolean;
		/** 移除按钮的提示文案 */
		removeTitle?: string;
		/** 多选模式：点击卡片改为切换选中，不再跳转详情 */
		selectable?: boolean;
		/** 已选中的系列 id */
		selectedIds?: string[];
	}>(),
	{
		sortable: false,
		removable: false,
		removeTitle: '移除',
		selectable: false,
		selectedIds: () => [],
	},
);

const emit = defineEmits<{
	(e: 'reorder', ids: string[]): void;
	(e: 'remove', seriesId: string): void;
	(e: 'select', seriesId: string): void;
}>();

const gridRef = useTemplateRef('gridRef');
/**
 * 本地镜像。
 *
 * 拖拽库直接对数组做 splice，而 `props.series` 是页面传下来的只读列表；
 * 用 shallowRef 承接领域对象——ref 会把 `Series` 包成 Proxy 并丢失私有字段类型。
 */
const items = shallowRef<Series[]>([]);
/** 拖拽过程中不要覆盖本地镜像，否则卡片会在手指底下弹回原位 */
let dragging = false;
/** 松手后浏览器仍会补发一次 click，落在卡片上就会跳进详情页 */
let suppressClickUntil = 0;

watch(
	() => props.series,
	(value) => {
		if (dragging) {
			return;
		}
		items.value = [...value];
	},
	{ immediate: true },
);

const draggable = useDraggable(gridRef, items, {
	animation: 180,
	disabled: !props.sortable,
	ghostClass: 'series-ghost',
	// 卡片右下角的收藏/移除按钮不参与拖拽，否则按住按钮滑动会把卡片拖走
	filter: '.card-action',
	// 统一走 fallback：原生 HTML5 拖拽会生成一张浏览器自己的半透明拖影，
	// 和卡片样式对不上，触摸设备上又根本用不到
	forceFallback: true,
	fallbackTolerance: 4,
	// 触屏按下即拖会抢走页面滚动，必须长按一小段时间才开始
	delay: 180,
	delayOnTouchOnly: true,
	touchStartThreshold: 4,
	// 领域对象内部持有 Ref（循环引用），库默认的 JSON 深拷贝会直接抛错
	clone: (item) => item,
	onStart() {
		dragging = true;
	},
	onEnd(event) {
		dragging = false;
		suppressClickUntil = Date.now() + 300;
		// 库原地调整数组，shallowRef 不会自动追踪，这里显式触发重渲染
		triggerRef(items);
		if (typeof event.oldIndex !== 'number' || typeof event.newIndex !== 'number') {
			return;
		}
		if (event.oldIndex === event.newIndex) {
			return;
		}
		emit(
			'reorder',
			items.value.map((series) => series.id),
		);
	},
});

/**
 * 排序开关跟随多选模式。
 *
 * `useDraggable` 的选项只在初始化时读一次，页面进入多选后要通过 `option()`
 * 关掉拖拽——否则点选卡片会被当成拖拽起点，选中操作时灵时不灵。
 */
watch(
	() => props.sortable,
	(value) => {
		draggable.option('disabled', !value);
	},
);

function onClickCapture(event: MouseEvent) {
	if (Date.now() >= suppressClickUntil) {
		return;
	}
	event.preventDefault();
	event.stopPropagation();
}
</script>

<style scoped lang="scss">
@use '@/scss/mixin/series-grid.scss' as series-grid;

.series-grid {
	// 列数与间距与首页共用同一套（mixin 里维护）
	@include series-grid.grid;
	width: 100%;
}

// 被拖走的那一项留在原位做占位：淡出即可，不需要额外的虚线框
.series-grid :deep(.series-ghost) {
	opacity: 0.35;
}
</style>
