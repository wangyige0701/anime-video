<template>
	<div class="video-episodes">
		<!--
			触屏全屏：从右侧滑出。
			全屏时浏览器只渲染全屏元素的子树，抽屉必须挂到该元素之下（`append-to`），
			挂到 body 会看不见。
		-->
		<template v-if="useDrawer">
			<button
				type="button"
				class="episodes-title"
				:disabled="props.disabled"
				@click.stop="status.onDrawerVisible()"
			>
				选集
			</button>
			<el-drawer
				:model-value="status.drawerVisible"
				@update:model-value="setDrawerVisible"
				direction="rtl"
				size="320px"
				:append-to="drawerTarget"
				:with-header="false"
				class="episodes-drawer"
			>
				<div class="drawer-panel">
					<p class="drawer-title">选集</p>
					<EpisodeList max-height="calc(100vh - 8rem)" @select="status.offDrawerVisible()" />
				</div>
			</el-drawer>
		</template>

		<el-popover
			v-else
			placement="top"
			effect="dark"
			:trigger="popoverTrigger"
			:fallback-placements="['top']"
			:offset="25"
			:show-arrow="false"
			:show-after="300"
			:popper-options="popperOptions"
			:append-to="props.popoverContainer || 'body'"
			:width="250"
			:disabled="props.disabled"
		>
			<template #reference>
				<span class="episodes-title">选集</span>
			</template>

			<div class="episodes-list">
				<EpisodeList :max-height="playerStore.isFullScreen ? '60vh' : '40vh'" />
			</div>
		</el-popover>
	</div>
</template>

<script setup lang="ts">
import { usePlayerStore } from '@/stores/player';
import { useCoarsePointer } from '@/utils/device';
import { playerPlatform } from '@/player/platform';
import EpisodeList from './EpisodeList.vue';

const props = withDefaults(
	defineProps<{
		popoverContainer?: HTMLElement | null;
		disabled?: boolean;
	}>(),

	{
		disabled: false,
	},
);

const popperOptions = { strategy: 'fixed' as const };
/**
 * 触屏改点击触发。
 *
 * Element Plus 默认 `hover`，而触屏不会产生 hover，面板等于打不开；
 * 判定用「有没有悬停能力」而不是宽度，横屏全屏（812px）同样需要点击。
 */
const popoverTrigger = computed(() => (useCoarsePointer().value ? 'click' : 'hover'));
const playerStore = usePlayerStore();
const isTouch = useCoarsePointer();
const status = useVueStatusRef('drawerVisible');

/** 抽屉只回传布尔值，这里翻译成 on/off */
function setDrawerVisible(value: boolean) {
	if (value) {
		status.onDrawerVisible();
		return;
	}
	status.offDrawerVisible();
}

/**
 * 触屏全屏用右侧抽屉。
 *
 * 全屏时手机横屏 812px，popover 只有 250px 宽、还挤在底部按钮上方，季与集都要折行；
 * 抽屉从右侧滑出、高度吃满，手指也不必收回到屏幕最下方。
 *
 * 判据是「触屏 + 全屏」而不是宽度：横屏全屏的宽度已经超过断点，按宽度判会退回
 * popover，那正是要改掉的形态。桌面（有 hover）与竖屏小窗口仍用 popover。
 */
const useDrawer = computed(() => isTouch.value && playerStore.isFullScreen);

/** 全屏元素随进出全屏变化，依赖 `isFullScreen` 触发重算 */
const drawerTarget = computed(() => {
	void playerStore.isFullScreen;
	return playerPlatform.fullscreen.getElement() ?? 'body';
});
</script>

<style scoped lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;
@use '@/video/common.scss' as *;

.video-episodes {
	line-height: 1;
}

.episodes-title {
	@include video-controller-reference;

	&:disabled {
		cursor: default;
		opacity: 0.5;
	}
}

.episodes-list {
	@include video-collapse;
	:deep(.el-scrollbar__wrap) {
		padding-left: 0;
	}
}

/* 抽屉内容：深色底，与播放器其余浮层同一套配色 */
.drawer-panel {
	display: flex;
	flex-direction: column;
	height: 100%;
	padding: 1.25rem 1rem 1rem;
	color: map.get(token.$theme, 'l-9');
	background-color: map.get(token.$theme, 'video-bg');

	.drawer-title {
		margin: 0 0 0.75rem;
		font-size: 1rem;
		font-weight: 600;
	}
}
</style>

<style lang="scss">
/* 抽屉被 teleport 到全屏元素，scoped 的属性选择器带不到它，只能写全局 */
.episodes-drawer.el-drawer {
	max-width: 82vw;
	background-color: transparent;

	.el-drawer__body {
		padding: 0;
		overflow: hidden;
	}
}
</style>
