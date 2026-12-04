<template>
	<div class="video-core" ref="videoCoreRef">
		<div class="video-player">
			<VideoPlayer :container="videoCoreRef || void 0" />
		</div>
		<div
			ref="videoMask"
			class="video-mask"
			:class="{ 'is-controller-active': playerStore.isControllerActive }"
			@click.stop="handleMaskClick"
			@dblclick="handleMaskDoubleClick"
			@wheel="handleMaskWheel"
			@touchstart="handleMaskTouchStart"
			@touchmove="handleMaskTouchMove"
			@touchend="handleMaskTouchEnd"
			@touchcancel="resetMaskTouch"
		>
			<div v-if="!narrowViewport" class="video-title">
				<VideoTitle />
			</div>
			<div ref="videoController" class="video-controller">
				<VideoController />
			</div>
			<div ref="closeButton" class="close">
				<el-button text @click.stop="close">
					<el-icon size="2rem">
						<CloseBold />
					</el-icon>
				</el-button>
			</div>
			<div
				class="video-play-icon"
				:class="{ 'is-hidden': isPlayIconHidden }"
				@click.stop="playerStore.togglePlay()"
			>
				<el-icon :size="playIconSize">
					<PlayToggleIcon :play="!playerStore.isPlaying" />
				</el-icon>
			</div>
			<!--
				竖屏小窗口不放预览：屏幕只有 200 多像素高，浮层一盖就没画面了。
				不按 `isTouch` 挂载：遮罩手势只认触摸事件，带触屏的笔记本（hover 可用）用手指拖动
				同样会写 `seekPreviewTime`，纯鼠标环境永远不会触发，多挂一个空组件没有代价。
			-->
			<VideoSeekPreview v-if="!narrowViewport" />
			<Transition name="volume-fade">
				<div v-if="status.volume || status.brightness" class="volume-tip">
					<el-icon class="video-icon">
						<Sunny v-if="status.brightness" />
						<VolumeToggleIcon
							v-else
							ref="volumeIcon"
							:volume="playerStore.volume"
							@update:volume="playerStore.setVolume($event)"
						/>
					</el-icon>
					<span class="volume-value">{{ gestureText }}</span>
				</div>
			</Transition>
		</div>
	</div>
</template>

<script setup lang="ts">
import type { ComputedRef } from 'vue';
import type { PlaylistEntry } from '@/player/playlist';
import { usePlayerStore } from '@/stores/player';
import VideoPlayer from './VideoPlayer.vue';
import VideoController from './VideoController.vue';
import VideoTitle from './VideoTitle.vue';
import VideoSeekPreview from './VideoSeekPreview.vue';
import { CloseBold, Sunny } from '@element-plus/icons-vue';
import PlayToggleIcon from '@/components/icons/PlayToggleIcon.vue';
import { useVideoControllerActivity } from '@/utils/useVideoControllerActivity';
import { useEventListener } from '@vueuse/core';
import { isEditingElement } from '@/utils/is';
import { triggerKeyboardEvent } from '@/keyboard/trigger';
import { useVideoMaskGesture, type SeekPreview } from '@/video/hooks/useVideoMaskGesture';
import { usePlayerKeyboard } from '@/video/hooks/usePlayerKeyboard';
import { useCoarsePointer, useMobileWidth } from '@/utils/device';
import { PLAYER_PLAYLIST } from '@/config/symbol';
import { bindPlaylist, setFullscreenTarget, usePlayerCommands } from '@/player/commands';
import { playerPlatform } from '@/player/platform';

const emit = defineEmits<{
	(e: 'close'): void;
}>();

const GESTURE_VOLUME_STEP = 1;
/**
 * 一格手势对应多少亮度。
 *
 * 音量按 10% 走（一屏高度约十格），亮度用 5%：手机屏幕对亮度更敏感，
 * 10% 一档会明显忽明忽暗。
 */
const GESTURE_BRIGHTNESS_STEP = 0.05;
const DEFAULT_BRIGHTNESS = 0.5;
/**
 * 触屏上工具栏的自动隐藏延迟。
 *
 * 手指操作完常常还要再点一下（选集、倍速），2s 太短，面板会在手还停在按钮上时消失。
 */
const TOUCH_CONTROLLER_HIDE_DELAY = 3500;
/**
 * 单击延迟。
 *
 * 双击的第一下也会先来一次 click，必须等过双击判定窗口再执行单击动作，否则
 * 「双击播放」会顺带把控制栏切一次。触屏的判定窗口比鼠标长，取 300ms。
 */
const CLICK_DELAY = 200;
const TOUCH_CLICK_DELAY = 300;
const playerStore = usePlayerStore();
const commands = usePlayerCommands();
const videoCoreRef = useTemplateRef('videoCoreRef');
const videoMask = useTemplateRef('videoMask');
const videoController = useTemplateRef('videoController');
const closeButton = useTemplateRef('closeButton');
const status = useVueStatusRef('volume', 'brightness');
const playlist = inject<ComputedRef<PlaylistEntry[]> | null>(PLAYER_PLAYLIST, null);
/**
 * 窄屏（竖屏手机）。标题在小窗口里放不下，直接不渲染；安卓全屏是横屏，
 * 宽度超过断点后这里自然为 false。
 */
const narrowViewport = useMobileWidth();
/**
 * 遮罩横滑中的状态。
 *
 * 进度提示（时间 + 预览图）由 `VideoSeekPreview` 自己读 store 里的目标时间，
 * 这里只留一个「正在拖进度」的标记，用来暂时收起居中的播放图标。
 */
const seekPreview = shallowRef<SeekPreview | null>(null);
/** 播放中、加载中或拖动进度时隐藏居中播放图标，避免遮挡画面与进度提示 */
const isPlayIconHidden = computed(() => playerStore.isPlaying || playerStore.isLoading || Boolean(seekPreview.value));
/**
 * 亮度只在壳里可调；浏览器里没有这个能力，左半屏退回音量。
 * `brightness` 为 null 表示还没读过，第一次滑动时才向原生要当前值。
 */
const brightnessSupported = playerPlatform.brightness.supported();
const brightness = ref<number | null>(null);
/** 是否真的改过亮度：只有改过才需要在卸载时交还系统 */
let brightnessTouched = false;
/** 同一块居中提示同时服务音量与亮度，避免两套一模一样的气泡 */
const gestureText = computed(() =>
	status.brightness ? `${Math.round((brightness.value ?? DEFAULT_BRIGHTNESS) * 100)}%` : `${playerStore.volume}%`,
);
const gesturePercent = computed(() =>
	status.brightness ? (brightness.value ?? DEFAULT_BRIGHTNESS) * 100 : playerStore.volume,
);
/** 触屏：单击只切控制栏，播放/暂停交给双击（手指点画面误触暂停的代价比多点一下大） */
const isTouch = useCoarsePointer();
/**
 * 居中播放图标的尺寸。
 *
 * 竖屏小窗口只有两百多像素高，96px 的图标几乎占满一半画面；横屏全屏保持原尺寸。
 */
const playIconSize = computed(() => (narrowViewport.value ? '3.5rem' : '6rem'));
/** 触屏留得更久，鼠标端保持原来的 2s */
const controllerHideDelay = computed(() => (isTouch.value ? TOUCH_CONTROLLER_HIDE_DELAY : void 0));
let playToggleTimeout: ReturnType<typeof setTimeout> | undefined;
let gestureTipTimeout: ReturnType<typeof setTimeout> | undefined;

/**
 * 播放列表由详情页 provide，绑定到命令层供换集、快捷键和自动连播共用；
 * 播放器卸载时解绑，避免命令层继续持有已经失效的列表。
 */
watch(
	() => playlist?.value,
	(entries) => bindPlaylist(entries ?? null),
	{ immediate: true },
);

const {
	handleWheel: handleMaskWheel,
	handleTouchStart: handleMaskTouchStart,
	handleTouchMove: handleMaskTouchMove,
	handleTouchEnd: handleMaskTouchEnd,
	resetTouch: resetMaskTouch,
} = useVideoMaskGesture({
	container: videoMask,
	excludedTarget: videoController,
	getDuration: () => playerStore.duration,
	getCurrentTime: () => playerStore.currentTime,
	onVerticalStep: (side, direction, count) => {
		if (side === 'left' && stepBrightness(direction * count)) {
			return;
		}
		const step = count * GESTURE_VOLUME_STEP;
		if (direction > 0) {
			volumeUp(step);
			return;
		}
		volumeDown(step);
	},
	// 先唤出控制栏并按住：看不到进度条的话，横向滑动等于盲操
	onSeekStart: () => playerStore.clearControllerActiveTimeout(true),
	onSeekPreview: (preview) => {
		seekPreview.value = preview;
		// 进度条跟着预览时间走，但不写 currentTime——那会让 <video> 逐帧 seek
		playerStore.setSeekPreviewTime(preview ? preview.target : null);
	},
	// 只在松手时提交一次：逐帧 seek 会让服务端不停生成无关分片
	onSeekCommit: (time) => playerStore.seek(time),
	onSeekEnd: () => playerStore.triggerControllerActive(),
});

usePlayerKeyboard({ volumeUp, volumeDown, close });

useVideoControllerActivity({
	container: videoMask,
	controller: videoController,
	persistentTargets: [closeButton],
	touch: isTouch.value,
	activate: () => playerStore.triggerControllerActive(controllerHideDelay.value),
	hold: () => playerStore.clearControllerActiveTimeout(true),
	deactivate: (immediate) => playerStore.triggerControllerInactive(immediate, controllerHideDelay.value),
});

useEventListener(window, 'keydown', (e) => {
	if (isEditingElement(e.target)) {
		return;
	}
	triggerKeyboardEvent(e);
});

/** 全屏真实状态只认浏览器事件，命令层与按钮都读同一份 store 标记 */
const stopFullscreenChange = playerPlatform.fullscreen.onChange(() => {
	playerStore.setIsFullScreen(playerPlatform.fullscreen.isActive());
});

/** 切到后台或锁屏时暂停，避免继续出声；回到前台不自动恢复，交给用户决定 */
const stopPageHidden = playerPlatform.lifecycle.onHidden(() => playerStore.pause());

/** 播放中保持屏幕常亮，暂停或卸载由平台层释放唤醒锁 */
watch(
	() => playerStore.isPlaying,
	(playing) => void playerPlatform.lifecycle.keepAwake(playing),
	{ immediate: true },
);

useEventListener(
	videoCoreRef,
	'click',
	(e) => {
		const target = e.target as HTMLElement;
		if (!target.closest) {
			return;
		}
		const button = target.closest('button');
		if (!button) {
			return;
		}
		button.blur();
	},
	{ capture: true },
);

onMounted(() => {
	setFullscreenTarget(videoCoreRef.value);
});

onBeforeUnmount(() => {
	playToggleTimeout && clearTimeout(playToggleTimeout);
	gestureTipTimeout && clearTimeout(gestureTipTimeout);
	// 改过的亮度要交还系统，否则退出播放器后整机屏幕亮度还停在我们设的值
	if (brightnessTouched) {
		playerPlatform.brightness.apply(-1);
	}
	stopFullscreenChange();
	stopPageHidden();
	void playerPlatform.lifecycle.keepAwake(false);
	// 路由切换等非 close 卸载时也要退出全屏，否则全屏层会盖在下一个页面上
	if (playerPlatform.fullscreen.isActive()) {
		void playerPlatform.fullscreen.exit();
		playerStore.setIsFullScreen(false);
	}
	setFullscreenTarget(null);
	bindPlaylist(null);
});

function toggleFullscreen() {
	void commands.toggleFullscreen();
}

/**
 * 单击。
 *
 * 桌面维持「单击播放/暂停、双击全屏」；触屏反过来：「单击切控制栏、双击播放/暂停」。
 * 手指点画面最常想做的是把控制栏叫出来，而误触暂停会打断观看；双击才是有明确意图的操作。
 */
function handleMaskClick() {
	clearTimeout(playToggleTimeout);
	playToggleTimeout = setTimeout(
		() => {
			playToggleTimeout = void 0;
			if (isTouch.value) {
				toggleController();
				return;
			}
			commands.togglePlay();
			playerStore.triggerControllerActive();
		},
		isTouch.value ? TOUCH_CLICK_DELAY : CLICK_DELAY,
	);
}

function handleMaskDoubleClick() {
	clearTimeout(playToggleTimeout);
	playToggleTimeout = void 0;
	if (isTouch.value) {
		commands.togglePlay();
		playerStore.triggerControllerActive();
		return;
	}
	toggleFullscreen();
}

/** 控制栏当前可见就收起，否则唤出并按 2s 重新计时 */
function toggleController() {
	if (playerStore.isControllerActive) {
		playerStore.triggerControllerInactive(true);
		return;
	}
	playerStore.triggerControllerActive();
}

function close() {
	if (playerPlatform.fullscreen.isActive()) {
		void playerPlatform.fullscreen.exit();
		playerStore.setIsFullScreen(false);
	}
	emit('close');
}

function volumeUp(step = 10) {
	playerStore.setVolume(playerStore.volume + step);
	showGestureTip('volume');
}

function volumeDown(step = 10) {
	playerStore.setVolume(playerStore.volume - step);
	showGestureTip('volume');
}

/**
 * 左半屏上下滑调亮度（B 站那套）。
 *
 * 返回 `false` 表示这台设备改不了亮度（浏览器、旧壳），调用方据此退回音量，
 * 免得左半边手势完全没反应。
 */
function stepBrightness(steps: number) {
	if (!brightnessSupported) {
		return false;
	}
	const current = brightness.value ?? playerPlatform.brightness.read() ?? DEFAULT_BRIGHTNESS;
	const next = Math.min(1, Math.max(0.02, current + steps * GESTURE_BRIGHTNESS_STEP));
	if (!playerPlatform.brightness.apply(next)) {
		return false;
	}
	brightness.value = next;
	brightnessTouched = true;
	showGestureTip('brightness');
	return true;
}

function showGestureTip(kind: 'volume' | 'brightness') {
	if (gestureTipTimeout) {
		clearTimeout(gestureTipTimeout);
	}
	if (kind === 'brightness') {
		status.onBrightness();
	} else {
		status.onVolume();
	}
	gestureTipTimeout = setTimeout(() => {
		gestureTipTimeout = void 0;
		status.offVolume();
		status.offBrightness();
	}, 1000);
}
</script>

<style scoped lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;

.video-core {
	width: 100%;
	height: 100%;
	position: relative;
	:deep(.el-button) {
		--el-fill-color-light: transparent;
		--el-fill-color: transparent;
		--el-button-hover-bg-color: transparent;
		--el-button-hover-text-color: inherit;
		--el-button-disabled-bg-color: transparent;
		--el-button-disabled-text-color: inherit;
		--el-button-active-bg-color: transparent;
		--el-button-active-text-color: inherit;
		height: auto;
		padding: 0;
		color: inherit;
		border: none;
	}
}

.video-player,
.video-mask {
	position: absolute;
	inset: 0;
}
.video-mask {
	cursor: none;
	z-index: 10;
	/**
	 * 控制栏收起时，整块遮罩里的光标一起隐藏。
	 *
	 * 只给遮罩本身写 `cursor: none` 不够：底部控制栏和顶部标题虽然已经透明，
	 * 仍然占着位置，它们自己的 `cursor: default`（按钮、滑块是 `pointer`）会盖过遮罩，
	 * 鼠标停在刚才操作过的那片区域时指针会一直留在画面上。
	 * 用 `!important` 压过这些子元素各自的 cursor；鼠标一动就会重新唤出控制栏，
	 * 那时这条选择器不命中，指针自然恢复。
	 */
	&:not(.is-controller-active) :deep(*) {
		cursor: none !important;
	}
	&.is-controller-active {
		cursor: pointer;
		.video-title,
		.video-controller,
		.close {
			opacity: 1;
		}
	}
}

.video-title,
.video-controller {
	cursor: default;
	width: 100%;
	position: absolute;
	opacity: 0;
	transition: opacity 0.3s ease;
	z-index: 2;
}
.video-title {
	top: 0;
	left: 0;
}
.video-controller {
	bottom: 0;
	left: 0;
}

.close {
	cursor: pointer;
	color: map.get(token.$theme, 'l-9');
	position: absolute;
	// 全屏下让开刘海与圆角，普通浏览器里 env() 取不到值时为 0
	top: calc(1rem + env(safe-area-inset-top, 0px));
	right: calc(1rem + env(safe-area-inset-right, 0px));
	opacity: 0;
	transition:
		opacity 0.3s ease,
		transform 0.2s ease-in-out;
	z-index: 20;
	&:hover {
		transform: scale(1.1);
	}
}

.video-play-icon {
	pointer-events: none;
	position: absolute;
	top: 50%;
	left: 50%;
	color: map.get(token.$theme, 'l-9');
	transform: translate(-50%, -50%);
	transition:
		color 0.24s ease,
		transform 0.24s ease,
		opacity 0.24s ease;
	opacity: 0.65;
	z-index: 20;
	&:hover {
		transform: translate(-50%, -50%) scale(1.06);
	}
	&.is-hidden {
		opacity: 0;
		transition-delay: 160ms;
	}
}

.volume-tip {
	display: flex;
	flex-direction: row;
	align-items: center;
	justify-content: center;
	gap: 0.625rem;
	min-width: 7rem;
	min-height: 3.25rem;
	position: absolute;
	top: 50%;
	left: 50%;
	transform: translate(-50%, -50%);
	pointer-events: none;
	overflow: hidden;
	background: map.get(token.$theme, 'video-volume-tip-bg');
	color: map.get(token.$theme, 'l-9');
	border: 1px solid map.get(token.$theme, 'video-volume-tip-border');
	border-radius: token.$radius-base;
	box-shadow: map.get(token.$theme, 'video-volume-tip-shadow');
	backdrop-filter: blur(12px) saturate(1.15);
	font-size: 1rem;
	font-weight: 600;
	padding: 0.75rem 1rem;
	z-index: 30;
	.video-icon {
		font-size: 1.375rem;
	}
	.volume-value {
		min-width: 3.5ch;
		text-align: right;
		font-variant-numeric: tabular-nums;
	}
	&::after {
		content: '';
		width: calc(v-bind('gesturePercent') * 1%);
		height: 3px;
		position: absolute;
		bottom: 0;
		left: 0;
		background: map.get(token.$theme, 'video-timeline-runway-bg');
		transition: width 0.16s ease-out;
	}
}

.volume-fade-enter-active {
	transition:
		opacity 0.18s ease-out,
		transform 0.24s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.volume-fade-leave-active {
	transition:
		opacity 0.16s ease-in,
		transform 0.16s ease-in;
}
.volume-fade-enter-from,
.volume-fade-leave-to {
	opacity: 0;
	transform: translate(-50%, calc(-50% + 8px)) scale(0.94);
}
</style>
