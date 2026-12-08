<template>
	<div class="floating-tools" :class="{ 'with-top': stackTopVisible }">
		<!--
			添加：单动作，点了直接开工。旧实现是一个「+」先展开菜单才有「添加动画」，
			多一步点击、展开的浮层还会盖住底部工具栏。
		-->
		<button
			v-if="canAdd"
			type="button"
			class="action action-add"
			:title="props.addLabel"
			:aria-label="props.addLabel"
			@click="emit('add')"
		>
			<span class="action-label">{{ props.addLabel }}</span>
			<span class="action-circle"
				><el-icon :size="20"><Plus /></el-icon
			></span>
		</button>

		<!--
			回到顶部：滚过阈值后自己从「添加」下方弹出来，不需要先展开任何东西。
			用 `Transition` 而不是 v-show：出现/消失在 DOM 上，弹性动画才不会被
			「先显示再播动画」的一帧闪出来。
		-->
		<Transition name="rise">
			<button
				v-if="stackTopVisible"
				type="button"
				class="action action-top"
				title="回到顶部"
				aria-label="回到顶部"
				@click="emit('top')"
			>
				<span class="action-label">回到顶部</span>
				<span class="action-circle"
					><el-icon :size="18"><Top /></el-icon
				></span>
			</button>
		</Transition>

		<!-- 没有「添加」权限时（手机 / 只读设备）只剩回到顶部，不预留双按钮的位置 -->
		<button
			v-if="soloTopVisible"
			type="button"
			class="action action-top solo"
			title="回到顶部"
			aria-label="回到顶部"
			@click="emit('top')"
		>
			<span class="action-label">回到顶部</span>
			<span class="action-circle"
				><el-icon :size="18"><Top /></el-icon
			></span>
		</button>
	</div>
</template>

<script setup lang="ts">
import { Plus, Top } from '@element-plus/icons-vue';

/**
 * 右下角的悬浮工具。
 *
 * 两件事各管各的，不再做成「一个主按钮 + 展开菜单」：
 * - 「添加」是单动作，点一下直接打开创建抽屉（`addLabel` 为空表示当前页不能添加）；
 * - 「回到顶部」在滚过阈值后**从添加按钮下方**弹出来，直接可点。
 *
 * 上一版是 FAB 展开式：点「+」后向上弹出「添加」「回到顶部」，展开的浮层比收起态高出一截，
 * 会压住首页底部的过滤栏，而且回到顶部要先展开一次——对一个纯滚动动作是多余的一步。
 *
 * 「回到顶部」占的那一格用容器的 `padding-bottom` 预留（见样式）：添加按钮随 padding
 * 过渡平滑上移，顶部按钮绝对定位落在让出的位置上，两者共用同一条回弹曲线。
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

const canAdd = computed(() => !!props.addLabel);
/** 有「添加」时，回到顶部排在它下面（需要预留一格） */
const stackTopVisible = computed(() => canAdd.value && props.topVisible);
/** 没有「添加」时，回到顶部自己就是主按钮 */
const soloTopVisible = computed(() => !canAdd.value && props.topVisible);
</script>

<style scoped lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;
@use '@/scss/mixin/device.scss' as device;
@use '@/scss/mixin/text.scss' as text;

$spring: cubic-bezier(0.34, 1.56, 0.64, 1);
/**
 * 布局位移动画**不回过冲**：`padding-bottom` 过冲时添加按钮会先冲高再落回，
 * 旁边的「回到顶部」是固定贴底的，两者相对位置抖一下看起来像没对齐。
 * 回弹只留给按钮自身的缩放。
 */
$slide: cubic-bezier(0.22, 1, 0.36, 1);
/** 单个圆形按钮的直径 + 与下一格的间距，等于预留出来的那一格 */
$slot-h: 52px;

.floating-tools {
	position: fixed;
	right: 28px;
	/**
	 * 首页底部的工具条高度由 `IndexFilterBar` 实测后发布到 `--filter-sheet-h`
	 * （桌面约 87px、展开标签后更高）。这里取
	 * `max(88px, 实测高度 + 12px 离底间距 + 16px 呼吸)`，任何宽度下都不会压到它；
	 * 别的页面没有这条栏（变量为 0），回落到 88px。
	 *
	 * **12px 必须与 `views/index.vue` 的 `--filter-float-gap` 一致**：
	 * 那条变量挂在 `.filter` 上，浮动件是它的兄弟节点，读不到。
	 */
	bottom: max(88px, calc(var(--filter-sheet-h, 0px) + 28px));
	z-index: 900;
	display: flex;
	flex-direction: column;
	align-items: flex-end;
	// 回到顶部那一格的空间：0 → 52px 过渡，添加按钮随之平滑上移
	padding-bottom: 0;
	transition: padding-bottom 0.34s $slide;
	pointer-events: none;

	&.with-top {
		padding-bottom: $slot-h;
	}
}

.action {
	// 文案绝对定位在圆钮左侧：留在流里会让按钮热区多出 76px（看不见却能点）
	position: relative;
	display: flex;
	align-items: center;
	padding: 0;
	border: 0;
	background: none;
	pointer-events: auto;
	cursor: pointer;

	&:focus-visible {
		outline: 2px solid map.get(token.$theme, 'l-8');
		outline-offset: 3px;
		border-radius: 24px;
	}
}

/** 回到顶部贴在预留格的底部：添加按钮上移多少，它就补进多少 */
.action-top {
	position: absolute;
	right: 0;
	bottom: 0;

	&.solo {
		position: static;
	}
}

.action-circle {
	display: flex;
	align-items: center;
	justify-content: center;
	width: 42px;
	height: 42px;
	border-radius: 50%;
	background-color: map.get(token.$theme, 'd-2');
	color: map.get(token.$theme, 'l-9');
	box-shadow:
		0 0 0 1px map.get(token.$theme, 'primary'),
		0 6px 16px map.get(token.$theme, 'd-3');
	transition:
		background-color 0.2s ease,
		transform 0.24s $spring;
}

.action:hover .action-circle {
	background-color: map.get(token.$theme, 'd-1');
}

.action:active .action-circle {
	transform: scale(0.94);
}

/**
 * 文案做成贴着小圆钮的胶囊：只读图标猜不出是「添加季」还是「添加动画」。
 * 悬停才出现——两个按钮一旦常驻说明会变成一直挂在右下角的字条。
 */
.action-label {
	position: absolute;
	right: calc(100% + 8px);
	top: 50%;
	padding: 5px 10px;
	border-radius: 999px;
	background-color: map.get(token.$theme, 'd-3');
	box-shadow: 0 0 0 1px map.get(token.$theme, 'l-3');
	color: map.get(token.$theme, 'l-9');
	white-space: nowrap;
	opacity: 0;
	transform: translate(6px, -50%);
	transition:
		opacity 0.18s ease,
		transform 0.28s $spring;
	@include text.text(0.75rem, 1.4);

	.action:hover &,
	.action:focus-visible & {
		opacity: 1;
		transform: translate(0, -50%);
	}
}

/**
 * 回到顶部的出现动画。
 *
 * 从添加按钮的方向（上方）缩着滑下来，落位时带一点过冲——看起来像「被按出来」，
 * 而不是淡入一块死板的圆。`transform-origin` 放右上，缩放时贴着按钮列不跑偏。
 */
.rise-enter-active,
.rise-leave-active {
	transition:
		opacity 0.2s ease,
		transform 0.34s $spring;
}

.rise-enter-from,
.rise-leave-to {
	opacity: 0;
	transform: translateY(-12px) scale(0.55);
}

.action-top {
	transform-origin: top right;
}

// 窄屏底部多了标签栏与工具条，整体上移让开
@include device.mobile {
	.floating-tools {
		right: 16px;
		bottom: calc(
			#{token.$tabbar-height} + env(safe-area-inset-bottom, 0px) + 5px + var(--filter-sheet-h, 61px) + 12px
		);
	}
}
</style>
