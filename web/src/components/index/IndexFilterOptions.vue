<template>
	<div
		ref="root"
		class="filter-options"
		:class="{ expandable: canExpand, expanded, 'is-compact': compact }"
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
 * - 桌面：标签只露一行，放不下时右侧渐隐，鼠标悬浮在栏上方浮出完整标签；
 * - 紧凑版面（窄屏 / 触屏）：不裁切、不浮出，标签全部铺开，由过滤栏自己滚动。
 *   手机上不叠浮层——浮层会盖住过滤栏里的分段控件，层级也说不清。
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
/** 指针是否停在标签组上 */
const hovering = ref(false);
/** 标签是否超过一行，只有超过时才需要悬浮展开 */
const expandable = ref(false);

/**
 * 紧凑版面：窄屏或触屏。
 *
 * 触屏上 `pointerenter` 会在手指按下时触发、抬手后立刻 `pointerleave`，
 * 沿用 hover 的话面板会闪一下就消失；窄窗口里的鼠标悬停同样会把面板
 * 盖到过滤栏自己的控件上，所以两者都不走悬停。
 */
const compact = useCompactLayout();

const canExpand = computed(() => expandable.value);
const expanded = computed(() => expandable.value && hovering.value);

function onPointerEnter() {
	if (!compact.value) {
		hovering.value = true;
	}
}

function onPointerLeave() {
	hovering.value = false;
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
	if (!element || expanded.value || compact.value) {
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
