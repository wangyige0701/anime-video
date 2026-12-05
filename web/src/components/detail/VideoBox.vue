<template>
	<Transition name="box" :duration="transitionDuration" @after-enter="onAfterEnter" @after-leave="onAfterLeave">
		<div v-if="status.mounted" v-show="status.show" class="video-box">
			<div ref="container" class="video-container" :style="{ height: containerHeight + 'px' }">
				<VideoCore @close="hide()" />
			</div>
		</div>
	</Transition>
</template>

<script setup lang="ts">
import { useResizeObserver } from '@vueuse/core';
import VideoCore from '@/video/components/VideoCore.vue';
import { useLibraryStore } from '@/stores/library';
import { usePlayerStore } from '@/stores/player';
import { playerPlatform } from '@/player/platform';
import type { VideoPlayData } from '@/@types/video';

const props = withDefaults(
	defineProps<{
		/**
		 * 过渡时间，单位毫秒
		 */
		transitionDuration?: number;
	}>(),
	{
		transitionDuration: 300,
	},
);
const emit = defineEmits<{
	(e: 'beforeShow'): void;
	(e: 'show'): void;
	(e: 'beforeHide'): void;
	(e: 'hide'): void;
}>();

const status = useVueStatusRef('show', 'mounted');
const playerStore = usePlayerStore();
const container = useTemplateRef('container');
const containerHeight = ref(0);
let resolveTransition: (() => void) | undefined;

useResizeObserver(container, (enteries) => {
	const target = enteries[0];
	if (!target) {
		return;
	}
	const rect = target.contentRect;
	containerHeight.value = Number(((rect.width * 9) / 16).toFixed(2));
});

async function show() {
	if (status.show) {
		return;
	}
	emit('beforeShow');
	const transitionFinished = waitForTransition();
	status.onShow();
	status.onMounted();
	await transitionFinished;
}

async function hide() {
	if (!status.show) {
		return;
	}
	emit('beforeHide');
	const transitionFinished = waitForTransition();
	pause();
	status.offShow();
	await transitionFinished;
}

function waitForTransition() {
	return new Promise<void>((resolve) => {
		resolveTransition = resolve;
	});
}

function onAfterEnter() {
	emit('show');
	resolveTransition?.();
	resolveTransition = void 0;
}

function onAfterLeave() {
	emit('hide');
	resolveTransition?.();
	resolveTransition = void 0;
	status.offMounted();
}

async function openAndPlay(data: VideoPlayData) {
	await setVideo(data);
	await show();
	play();
}

async function setVideo(data: VideoPlayData) {
	await playerStore.setVideo(data);
	// 「最近浏览」统一在真正开始播放某一集时记录：系列 / 季 / 集由播放器写进
	// series_state，历史顺序在这里补。放在详情页加载时会把「只是打开看看」也记成看过。
	void useLibraryStore().markViewed(data.seriesId);
}

function play() {
	playerStore.play();
}

function pause() {
	playerStore.pause();
}

/** 播放器当前是否可见；路由守卫据此决定要不要拦下这次返回 */
function isVisible() {
	return status.show;
}

/**
 * 关闭播放器。
 *
 * 与用户点右上角一致：先退出全屏再收起，否则全屏层会留在浏览器里盖住下一个页面。
 * 路由返回统一走这里，不直接调 `hide()`。
 */
function close() {
	if (playerPlatform.fullscreen.isActive()) {
		playerStore.setIsFullScreen(false);
		void playerPlatform.fullscreen.exit();
	}
	return hide();
}

defineExpose({
	show,
	hide,
	close,
	isVisible,
	openAndPlay,
	setVideo,
	play,
	pause,
});
</script>

<style scoped lang="scss">
@use 'sass:map';
@use '@/scss/mixin/device.scss' as device;
@use '@/scss/token.scss' as token;

.video-box {
	--transition-duration: calc(v-bind('props.transitionDuration') * 1ms);
	display: flex;
	justify-content: center;
	align-items: center;
	position: fixed;
	inset: 0;
	z-index: 1000;
	background-color: map.get(token.$theme, 'video-mask-bg');
	backdrop-filter: blur(1px);
}

.video-container {
	width: 80%;
	max-width: 1200px;
	border-radius: 15px;
	background-color: map.get(token.$theme, 'video-bg');
	box-shadow: map.get(token.$theme, 'video-shadow');
	overflow: hidden;
}

/**
 * 竖屏手机：小窗口直接撑满窗口宽度。
 *
 * 80% 的留白在桌面上是为了让播放器「浮」在页面之上，而手机竖屏本来就只有 360~430px，
 * 再留 20% 会让画面缩到看不清；此时四周的遮罩也没有存在意义，圆角一并去掉。
 *
 * 只写宽度与圆角：高度仍由 `VideoBox` 按 16:9 算出，全屏走的是浏览器全屏层，
 * 不受这里影响。
 */
@include device.mobile {
	.video-box {
		// 遮罩铺满整屏、连顶部栏一起盖住：播放器打开时它就是这一屏的全部内容，
		// 留一条搜索框在外面只会让画面上下不对称。标题与控件各自用
		// `env(safe-area-inset-top)` 让开刘海，不靠遮罩整体下移。
		// 半透明遮罩在桌面上是「浮层」的暗示，竖屏 16:9 画面上下会各留近 300px，
		// 透出详情页内容反而像播放器没打开；手机上一律给纯黑底，上下就是正常黑边
		background-color: #000;
		backdrop-filter: none;
	}

	.video-container {
		width: 100%;
		max-width: none;
		border-radius: 0;
	}
}

.box-enter-active,
.box-leave-active {
	transition: opacity var(--transition-duration) cubic-bezier(0.2, 0.8, 0.2, 1);
	.video-container {
		transition: transform var(--transition-duration) cubic-bezier(0.2, 0.8, 0.2, 1);
	}
}

.box-enter-from,
.box-leave-to {
	opacity: 0;
	.video-container {
		transform: scale(0.96) translateY(5%);
	}
}
</style>
