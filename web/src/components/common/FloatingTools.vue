<template>
	<div class="floating-tools" :class="{ open: expanded, 'has-dial': canAdd }">
		<!-- 展开态的子项：从主按钮向上依次弹出；关闭后仍占 DOM 以便反向过渡 -->
		<div v-if="canAdd" class="items" role="menu" :aria-hidden="!expanded" @keydown.esc="expanded = false">
			<button
				v-if="topVisible"
				class="item"
				type="button"
				title="回到顶部"
				aria-label="回到顶部"
				:style="{ '--delay': '0ms' }"
				@click="act('top')"
			>
				<span class="item-label">回到顶部</span>
				<span class="item-circle"
					><el-icon :size="17"><Top /></el-icon
				></span>
			</button>

			<button
				class="item item-add"
				type="button"
				:title="addLabel"
				:aria-label="addLabel"
				:style="{ '--delay': topVisible ? '60ms' : '0ms' }"
				@click="act('add')"
			>
				<span class="item-label">{{ addLabel }}</span>
				<span class="item-circle"
					><el-icon :size="17"><Plus /></el-icon
				></span>
			</button>
		</div>

		<!-- 只有「回到顶部」时不做展开：一个动作不值得先点一下再点一下 -->
		<button
			v-if="!canAdd && topVisible"
			class="main main-plain"
			type="button"
			title="回到顶部"
			aria-label="回到顶部"
			@click="emit('top')"
		>
			<el-icon :size="18"><Top /></el-icon>
		</button>

		<button
			v-if="canAdd"
			class="main"
			type="button"
			:title="expanded ? '收起' : addLabel"
			:aria-label="expanded ? '收起工具' : addLabel"
			:aria-expanded="expanded"
			@click="expanded = !expanded"
		>
			<el-icon class="main-icon" :size="20"><Plus /></el-icon>
		</button>
	</div>
</template>

<script setup lang="ts">
import { Plus, Top } from '@element-plus/icons-vue';

/**
 * 右下角的悬浮工具组。
 *
 * 成熟产品的做法是「一个主按钮 + 向上弹出的动作」：主按钮点开才出现「添加」「回到顶部」，
 * 收起时不占视线。这里把它和原来的回到顶部合并成一个组件——两个圆形按钮上下叠着
 * 各自谈动画，反而不像一套东西。
 *
 * 只有「回到顶部」可做时（未登录管理权限、或不在能添加的页面）不做展开：
 * 一个动作的「展开」是多余的一次点击，直接还原成原来的单一按钮。
 *
 * 动画用 `cubic-bezier(.34,1.56,.64,1)` 的回弹曲线，子项按 `--delay` 依次上浮，
 * 主按钮的加号旋转 45° 变成叉号——这是 FAB 的通行语义，不需要额外文字解释。
 */
const props = defineProps<{
	/** 主滚动区是否已滚过阈值：由 `App.vue` 的 scroll 事件决定 */
	topVisible: boolean;
	/** 当前页面注册的「添加」文案；为空表示该页不能添加（手机 / 只读设备） */
	addLabel?: string;
}>();

const emit = defineEmits<{
	top: [];
	add: [];
}>();

const expanded = ref(false);
const canAdd = computed(() => !!props.addLabel);

/** 点击子项：先收起，再交给外部——抽屉/滚动都是重活，留一点时间让动画先走完 */
function act(action: 'top' | 'add') {
	expanded.value = false;
	if (action === 'top') {
		emit('top');
		return;
	}
	emit('add');
}

/** 滚回顶部后没有任何可展开项时自动收起，避免留一个悬空的叉号 */
watch(
	() => props.topVisible,
	(visible) => {
		if (!visible && !canAdd.value) {
			expanded.value = false;
		}
	},
);
</script>

<style scoped lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;
@use '@/scss/mixin/device.scss' as device;
@use '@/scss/mixin/text.scss' as text;

$spring: cubic-bezier(0.34, 1.56, 0.64, 1);

.floating-tools {
	position: fixed;
	right: 28px;
	/**
	 * 首页底部的工具条高度由 `IndexFilterBar` 实测后发布到 `--filter-sheet-h`
	 * （桌面约 87px、窄屏收起 40px、展开更高）。这里取
	 * `max(88px, 实测高度 + 5px + 16px)`，任何宽度下都不会压到它；
	 * 别的页面没有这条栏（变量不存在），回落到 88px。
	 */
	bottom: max(88px, calc(5px + var(--filter-sheet-h, 0px) + 16px));
	z-index: 900;
	display: flex;
	flex-direction: column;
	align-items: flex-end;
	gap: 10px;
	pointer-events: none;
}

.main,
.item-circle {
	display: flex;
	align-items: center;
	justify-content: center;
	width: 42px;
	height: 42px;
	padding: 0;
	border: 0;
	border-radius: 50%;
	background-color: map.get(token.$theme, 'd-2');
	color: map.get(token.$theme, 'l-9');
	box-shadow:
		0 0 0 1px map.get(token.$theme, 'primary'),
		0 6px 16px map.get(token.$theme, 'd-3');
}

.main {
	pointer-events: auto;
	cursor: pointer;
	transition:
		background-color 0.2s ease,
		box-shadow 0.2s ease,
		transform 0.24s $spring;

	&:hover {
		background-color: map.get(token.$theme, 'd-1');
	}

	&:active {
		transform: scale(0.94);
	}

	&:focus-visible {
		outline: 2px solid map.get(token.$theme, 'l-8');
		outline-offset: 2px;
	}
}

/** 主按钮的加号转 45° 就是「关闭」：FAB 的通行语义，不额外加文字 */
.main-icon {
	transition: transform 0.28s $spring;
}

.floating-tools.open .main-icon {
	transform: rotate(45deg);
}

.items {
	display: flex;
	flex-direction: column;
	align-items: flex-end;
	gap: 10px;
}

.item {
	display: flex;
	align-items: center;
	gap: 8px;
	padding: 0;
	border: 0;
	background: none;
	opacity: 0;
	transform: translateY(14px) scale(0.72);
	transform-origin: bottom right;
	pointer-events: none;
	transition:
		opacity 0.16s ease var(--delay, 0ms),
		transform 0.28s $spring var(--delay, 0ms);
	cursor: pointer;

	&:focus-visible {
		outline: 2px solid map.get(token.$theme, 'l-8');
		outline-offset: 3px;
		border-radius: 24px;
	}
}

.floating-tools.open .item {
	opacity: 1;
	transform: translateY(0) scale(1);
	pointer-events: auto;
}

/** 文案做成贴着小圆钮的胶囊：只读图标猜不出「添加季」还是「添加动画」 */
.item-label {
	padding: 5px 10px;
	border-radius: 999px;
	background-color: map.get(token.$theme, 'd-3');
	box-shadow: 0 0 0 1px map.get(token.$theme, 'l-3');
	color: map.get(token.$theme, 'l-9');
	white-space: nowrap;
	@include text.text(0.75rem, 1.4);
}

.item-circle {
	transition: background-color 0.2s ease;
}

.item:hover .item-circle {
	background-color: map.get(token.$theme, 'd-1');
}

// 窄屏底部多了标签栏与工具条，整体上移让开（与原来的回到顶部同一套偏移）
@include device.mobile {
	.floating-tools {
		right: 16px;
		bottom: calc(
			#{token.$tabbar-height} + env(safe-area-inset-bottom, 0px) + 5px + var(--filter-sheet-h, 61px) + 12px
		);
	}
}
</style>
