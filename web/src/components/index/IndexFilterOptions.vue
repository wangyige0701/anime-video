<template>
	<div
		ref="root"
		class="filter-options"
		:class="{ expandable: canExpand, expanded, 'is-compact': compact }"
		:style="fullHeightStyle"
		@pointerenter="onPointerEnter"
		@pointerleave="onPointerLeave"
	>
		<div ref="row" class="row">
			<button
				v-for="option in props.options"
				:key="option.id"
				type="button"
				class="option"
				:class="{ active: props.modelValue.includes(option.id) }"
				@click="toggle(option.id)"
			>
				{{ option.name }}
			</button>
		</div>
	</div>
</template>

<script setup lang="ts">
/**
 * 通用多选标签组。
 *
 * 标签过滤与状态过滤的交互完全一致，只差数据源，因此抽成同一组件，
 * 由调用方传入选项集合与当前选中值。
 *
 * 两种版面两种行为：
 * - 桌面：标签只露一行，放不下时右侧渐隐，鼠标悬浮后**过滤栏整体向上长高**，
 *   把剩下的标签行补出来——不是弹一层浮层去盖列表；
 * - 紧凑版面（窄屏 / 触屏）：不裁切、不靠悬停，标签全部铺开，由过滤栏自己滚动。
 */
import { useCompactLayout } from '@/utils/device';

const props = defineProps<{
	/** 可选项目集合 */
	options: ReadonlyArray<{ id: number; name: string }>;
	/** 当前选中的 ID 集合，空数组表示不过滤 */
	modelValue: number[];
}>();

const emit = defineEmits<{
	(e: 'update:modelValue', value: number[]): void;
}>();

const root = useTemplateRef('root');
const row = useTemplateRef('row');
const status = useVueStatusRef('hovering', 'expandable');
/**
 * 展开后的完整高度（像素）。
 *
 * 高度要能从 26px 过渡到「刚好放下所有行」——`height: auto` 无法做过渡，
 * 所以这里量出实际值写成 CSS 变量。收起态下 `scrollHeight` 返回的仍是内容总高
 * （被 `overflow: hidden` 裁掉的部分照样算），一次测量两个状态都能用。
 */
const fullHeight = ref(0);
const fullHeightStyle = computed(() => ({ '--row-full-h': `${fullHeight.value}px` }));

/**
 * 紧凑版面：窄屏或触屏。
 *
 * 触屏上 `pointerenter` 会在手指按下时触发、抬手后立刻 `pointerleave`，
 * 沿用 hover 的话面板会闪一下就消失；窄窗口里的鼠标悬停同样会把面板
 * 盖到过滤栏自己的控件上，所以两者都不走悬停。
 */
const compact = useCompactLayout();

const canExpand = computed(() => status.expandable);
const expanded = computed(() => status.expandable && status.hovering);

function onPointerEnter() {
	if (!compact.value) {
		status.onHovering();
	}
}

function onPointerLeave() {
	status.offHovering();
}

/**
 * 量高度 + 判断是否换行。
 *
 * 收起态容器高度固定一行（26px）且 `overflow: hidden`，所以：
 * - 行内容的 `scrollHeight` = 完整高度 → 写进 `--row-full-h` 供展开过渡；
 * - 它大于容器 `clientHeight` 就说明有第二行 → 需要展开。
 *
 * 展开态不做「是否换行」的判定：那时容器高度已经等于内容高度，再判必然得到「不换行」，
 * 会在悬停中途把面板收回去。完整高度仍然更新，宽度变化后展开高度才不会停在旧值。
 */
function measure() {
	const element = row.value;
	const container = root.value;
	if (!element || !container) {
		return;
	}
	fullHeight.value = element.scrollHeight;
	if (compact.value || expanded.value) {
		return;
	}
	if (element.scrollHeight > container.clientHeight + 1) {
		status.onExpandable();
	} else {
		status.offExpandable();
	}
}

let observer: ResizeObserver | undefined;

onMounted(() => {
	measure();
	// 窗口缩放、过滤栏宽度变化都会影响是否换行
	observer = new ResizeObserver(() => measure());
	if (root.value) {
		observer.observe(root.value);
	}
});

onBeforeUnmount(() => {
	observer?.disconnect();
	observer = void 0;
});

// 选项集合变化后按钮数量改变，需要重新判断是否超出单行
watch(
	() => props.options.length,
	() => nextTick(measure),
);

// 收起后回到「一行裁切」的形态，展开期间跳过的测量要补上
watch(expanded, (value) => {
	if (!value) {
		nextTick(measure);
	}
});

/** 点击切换选中状态：已选中则移除，未选中则追加 */
function toggle(id: number) {
	const selected = props.modelValue.includes(id)
		? props.modelValue.filter((item) => item !== id)
		: [...props.modelValue, id];
	emit('update:modelValue', selected);
}
</script>

<style scoped lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;

/** 一行标签的高度；展开态从这个值过渡到实测完整高度 */
$row-h: 26px;
/** 回弹曲线：过滤栏向上长高时带一点过冲，读起来像「被顶起来」而不是硬切 */
$rise: cubic-bezier(0.22, 1.32, 0.36, 1);

.filter-options {
	position: relative;
	width: 100%;
	height: $row-h;
	// 收起态只露一行，多出来的行被这里裁掉
	overflow: hidden;
	transition: height 0.36s $rise;
}

/**
 * 展开：容器高度长到实测的完整高度。
 *
 * 容器在过滤栏内部、过滤栏贴底定位，因此「长高」在视觉上就是**整条工具栏向上抬高**：
 * 补出来的标签行占住新增的高度，列表不被浮层遮挡（旧实现是绝对定位的浮层盖上去）。
 */
.filter-options.expanded {
	height: var(--row-full-h, auto);
}

.row {
	display: flex;
	flex-direction: row;
	flex-wrap: wrap;
	align-items: center;
	gap: 8px;
}

// 被裁掉的一侧加渐隐，提示还有更多标签可以悬浮查看
.filter-options.expandable:not(.expanded)::after {
	content: '';
	position: absolute;
	top: 0;
	right: 0;
	width: 48px;
	height: $row-h;
	background: linear-gradient(90deg, transparent, map.get(token.$theme, 'sidebar-bg'));
	pointer-events: none;
}

.option {
	flex: 0 0 auto;
	cursor: pointer;
	padding: 4px 10px;
	font-size: 0.8125rem;
	line-height: 1.2;
	color: map.get(token.$theme, 'l-8');
	background-color: transparent;
	border: 1px solid map.get(token.$theme, 'd-3');
	border-radius: 5px;
	transition:
		color 0.2s ease,
		background-color 0.2s ease,
		border-color 0.2s ease;
	&:hover {
		color: map.get(token.$theme, 'l-9');
		background-color: map.get(token.$theme, 'd-3');
		border-color: map.get(token.$theme, 'l-2');
	}
	&.active {
		color: #fff;
		background-color: map.get(token.$theme, 'primary');
		border-color: map.get(token.$theme, 'l-5');
	}
}

/**
 * 紧凑版面：不裁切、不浮出，标签全部铺开。
 *
 * 过滤栏的第二行由内容撑开（最高 `--filter-content-max`，超出在栏内滚动），
 * 所以这里只需要把「一行裁切」和「悬浮浮层」这两条桌面规则撤掉。
 */
.filter-options.is-compact {
	position: static;
	height: auto;
	overflow: visible;
	transition: none;

	.row {
		max-height: none;
		overflow: visible;
	}

	// 手指要点的东西，撑到整行高
	.option {
		min-height: var(--filter-row-h, 32px);
		padding: 0 12px;
	}

	// 有整行宽度铺开，不再需要「右边渐隐」这种只可意会的暗示
	&.expandable:not(.expanded)::after {
		display: none;
	}
}
</style>
