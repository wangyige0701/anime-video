<template>
	<div
		ref="root"
		class="filter-options"
		:class="{ expandable: canExpand, expanded: expanded, 'is-touch': coarse }"
		@pointerenter="onPointerEnter"
		@pointerleave="onPointerLeave"
	>
		<div ref="row" class="row">
			<!-- 收起按钮混排在标签里：不与面板外的任何定位打架，手指也不用伸到屏幕边缘 -->
			<button v-if="coarse && expanded" type="button" class="option collapse" @click.stop="pinned = false">
				收起
			</button>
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

		<!-- 触屏没有 hover：收起时给一个明确的入口，否则第二行的标签永远看不到 -->
		<button v-if="coarse && canExpand && !expanded" type="button" class="more" @click.stop="pinned = true">
			更多
		</button>
	</div>
</template>

<script setup lang="ts">
/**
 * 通用多选标签组。
 *
 * 标签过滤与状态过滤的交互完全一致，只差数据源，因此抽成同一组件，
 * 由调用方传入选项集合与当前选中值。
 *
 * 标签数量变多后不能把过滤栏撑高：默认只显示一行（超出部分裁掉），
 * 鼠标悬浮时才向上浮出完整标签，交互与时间轴展开一致。
 * 触屏没有悬停能力，改为点「更多」展开、点面板外或「收起」收回。
 */
import { useCoarsePointer } from '@/utils/pointer';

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
/** 指针是否停在标签组上 */
const hovering = ref(false);
/** 触屏下点击「更多」后的展开态：触摸没有悬停，只能用点击表达「我想看全部」 */
const pinned = ref(false);
/** 标签是否超过一行，只有超过时才需要展开 */
const expandable = ref(false);

/**
 * 触屏与鼠标是两条通道。
 *
 * 触屏上 `pointerenter` 会在手指按下时触发、抬手后立刻 `pointerleave`，
 * 沿用 hover 的话面板会闪一下就消失，标签根本选不到。
 */
const coarse = useCoarsePointer();

/**
 * 是否提供展开入口。
 *
 * 桌面按实际测量：标签一行放得下就没有展开的必要。
 * 触屏一律提供：手机字体、滚动条宽度、系统字号缩放都会影响换行判断，
 * 一旦测偏（判定为「放得下」），被裁掉的标签就再也没有入口可点。
 */
const canExpand = computed(() => (coarse.value ? props.options.length > 0 : expandable.value));
const expanded = computed(() => canExpand.value && (coarse.value ? pinned.value : hovering.value));

function onPointerEnter() {
	if (!coarse.value) {
		hovering.value = true;
	}
}

function onPointerLeave() {
	if (!coarse.value) {
		hovering.value = false;
	}
}

/** 点面板外收起：触屏展开的面板会盖住半张卡片，不给个关闭手势很难退回去 */
function onDocumentPointerDown(event: PointerEvent) {
	if (!pinned.value) {
		return;
	}
	const element = root.value;
	if (element && !element.contains(event.target as Node)) {
		pinned.value = false;
	}
}

/**
 * 判断标签是否换行。
 *
 * 收起态使用「允许换行 + 最大高度一行 + 溢出隐藏」，
 * 因此 `scrollHeight` 大于可视高度就说明存在第二行；展开态是绝对定位，
 * 测量结果没有意义，直接跳过。
 */
function measure() {
	const element = row.value;
	if (!element || expanded.value) {
		return;
	}
	expandable.value = element.scrollHeight > element.clientHeight + 1;
}

let observer: ResizeObserver | undefined;

onMounted(() => {
	measure();
	// 窗口缩放、过滤栏宽度变化都会影响是否换行
	observer = new ResizeObserver(() => measure());
	if (root.value) {
		observer.observe(root.value);
	}
	document.addEventListener('pointerdown', onDocumentPointerDown);
});

onBeforeUnmount(() => {
	observer?.disconnect();
	observer = void 0;
	document.removeEventListener('pointerdown', onDocumentPointerDown);
});

// 选项集合变化后按钮数量改变，需要重新判断是否超出单行
watch(
	() => props.options.length,
	() => nextTick(measure),
);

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

.filter-options {
	position: relative;
	width: 100%;
	height: 26px;
}

.row {
	display: flex;
	flex-direction: row;
	flex-wrap: wrap;
	align-items: center;
	gap: 8px;
	overflow: hidden;
	// 收起态只允许一行，超出部分被裁掉
	max-height: 26px;
}

// 超过一行时悬浮展开，向上浮出完整标签，不推挤列表
// 与时间轴面板保持一致：不透明深色底，避免透出封面干扰标签识读
.filter-options.expanded .row {
	position: absolute;
	left: 0;
	right: 0;
	bottom: 0;
	max-height: none;
	overflow: visible;
	padding: 8px;
	background-color: map.get(token.$theme, 'd-8');
	border: 1px solid map.get(token.$theme, 'd-5');
	border-radius: 8px;
	box-shadow:
		0 -10px 28px rgba(#000, 0.42),
		0 0 0 1px rgba(#000, 0.24);
}

// 被裁掉的一侧加渐隐，提示还有更多标签可以悬浮查看
.filter-options.expandable:not(.expanded)::after {
	content: '';
	position: absolute;
	top: 0;
	right: 0;
	width: 48px;
	height: 26px;
	background: linear-gradient(90deg, transparent, map.get(token.$theme, 'sidebar-bg'));
	pointer-events: none;
}

// 触屏收起态的入口：渐隐只是「还有更多」的暗示，手指需要的是能点的东西
.filter-options.is-touch.expandable:not(.expanded)::after {
	display: none;
}

.more {
	position: absolute;
	top: 0;
	right: 0;
	z-index: 1;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	height: 26px;
	padding: 0 10px;
	font-size: 0.75rem;
	color: map.get(token.$theme, 'l-8');
	background-color: map.get(token.$theme, 'sidebar-bg');
	border: 1px solid map.get(token.$theme, 'd-5');
	border-radius: 13px;
	// 与左侧被裁掉的标签之间留一条缝，否则文字会粘在一起
	box-shadow: -8px 0 10px map.get(token.$theme, 'sidebar-bg');

	&:active {
		color: map.get(token.$theme, 'l-9');
		border-color: map.get(token.$theme, 'l-4');
	}
}

// 触屏展开面板：底边对齐过滤栏上沿，并限高滚动。
// 标签最多时接近 50 个，全部铺开会占到屏幕六成；限到 40vh 后一次能看到十几项，
// 剩下的手指滑动，面板也不会盖住过滤栏第一行的分段控件。
.filter-options.is-touch.expanded .row {
	// 38px = 过滤栏内边距 8 + 第一行分段控件 24 + 行间 gap 6
	bottom: calc(100% + 38px);
	max-height: 40vh;
	padding: 10px;
	gap: 8px;
	overflow-y: auto;
	overscroll-behavior: contain;
}

.filter-options.is-touch .option {
	min-height: 32px;
	padding: 0 12px;
}

// 收起按钮跟着标签混排，用虚线边与「可多选」的标签区分开。
// 只在触屏渲染（`coarse` 为真），所以不需要 hover 态——触屏没有悬停
.option.collapse {
	color: map.get(token.$theme, 'l-6');
	border-style: dashed;
	background-color: transparent;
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
</style>
