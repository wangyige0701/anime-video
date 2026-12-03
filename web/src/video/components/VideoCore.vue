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
			<div v-if="!compactPlayer" class="video-title">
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
				<el-icon size="6rem">
					<PlayToggleIcon :play="!playerStore.isPlaying" />
				</el-icon>
			</div>
			<Transition name="volume-fade">
				<div v-if="status.volume" class="volume-tip">
					<el-icon class="video-icon">
						<VolumeToggleIcon
							ref="volumeIcon"
							:volume="playerStore.volume"
							@update:volume="playerStore.setVolume($event)"
						/>
					</el-icon>
					<span class="volume-value">{{ volumeText }}</span>
				</div>
			</Transition>
			<Transition name="volume-fade">
				<div v-if="seekPreview" class="seek-tip">
					<span class="seek-tip__delta">{{ seekDeltaText }}</span>
					<span class="seek-tip__time">{{ seekTargetText }}</span>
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
import { CloseBold } from '@element-plus/icons-vue';
import PlayToggleIcon from '@/components/icons/PlayToggleIcon.vue';
import { useVideoControllerActivity } from '@/utils/useVideoControllerActivity';
import { useEventListener } from '@vueuse/core';
import { isEditingElement } from '@/utils/is';
import { triggerKeyboardEvent } from '@/keyboard/trigger';
import { useVideoMaskGesture, type SeekPreview } from '@/video/hooks/useVideoMaskGesture';
import { usePlayerKeyboard } from '@/video/hooks/usePlayerKeyboard';
import { useCompactPlayer } from '@/video/hooks/useCompactPlayer';
import { useCoarsePointer } from '@/utils/device';
import { formatDuration } from '@/utils/duration';
import { PLAYER_PLAYLIST } from '@/config/symbol';
import { bindPlaylist, setFullscreenTarget, usePlayerCommands } from '@/player/commands';
import { playerPlatform } from '@/player/platform';

const emit = defineEmits<{
	(e: 'close'): void;
}>();

const GESTURE_VOLUME_STEP = 1;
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
const status = useVueStatusRef('volume');
const playlist = inject<ComputedRef<PlaylistEntry[]> | null>(PLAYER_PLAYLIST, null);
/** 竖屏小窗口：标题区与精简控制栏共用这一份判定，避免两处各写一遍条件 */
const compactPlayer = useCompactPlayer();
/** 横向拖动中的进度预览；非空表示正在拖动 */
const seekPreview = shallowRef<SeekPreview | null>(null);
/** 播放中、加载中或拖动进度时隐藏居中播放图标，避免遮挡画面与进度提示 */
const isPlayIconHidden = computed(() => playerStore.isPlaying || playerStore.isLoading || Boolean(seekPreview.value));
const volumeText = computed(() => `${playerStore.volume}%`);
/** 触屏：单击只切控制栏，播放/暂停交给双击（手指点画面误触暂停的代价比多点一下大） */
const isTouch = useCoarsePointer();
const seekTargetText = computed(() => formatDuration(seekPreview.value?.target ?? 0, playerStore.duration));
const seekDeltaText = computed(() => {
	const delta = Math.round(seekPreview.value?.delta ?? 0);
	return `${delta < 0 ? '-' : '+'}${formatDuration(Math.abs(delta))}`;
});
let playToggleTimeout: ReturnType<typeof setTimeout> | undefined;
let volumeTipTimeout: ReturnType<typeof setTimeout> | undefined;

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
	onVolumeStep: (direction, count) => {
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
	activate: playerStore.triggerControllerActive,
	hold: () => playerStore.clearControllerActiveTimeout(true),
	deactivate: playerStore.triggerControllerInactive,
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
	volumeTipTimeout && clearTimeout(volumeTipTimeout);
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
	showVolumeTip();
}

function volumeDown(step = 10) {
	playerStore.setVolume(playerStore.volume - step);
	showVolumeTip();
}

function showVolumeTip() {
	if (volumeTipTimeout) {
		clearTimeout(volumeTipTimeout);
	}
	status.onVolume();
	volumeTipTimeout = setTimeout(() => {
		volumeTipTimeout = void 0;
		status.offVolume();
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
		width: calc(v-bind('playerStore.volume') * 1%);
		height: 3px;
		position: absolute;
		bottom: 0;
		left: 0;
		background: map.get(token.$theme, 'video-timeline-runway-bg');
		transition: width 0.16s ease-out;
	}
}

.seek-tip {
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 0.25rem;
	min-width: 8rem;
	position: absolute;
	top: 50%;
	left: 50%;
	transform: translate(-50%, -50%);
	pointer-events: none;
	background: map.get(token.$theme, 'video-volume-tip-bg');
	color: map.get(token.$theme, 'l-9');
	border: 1px solid map.get(token.$theme, 'video-volume-tip-border');
	border-radius: token.$radius-base;
	box-shadow: map.get(token.$theme, 'video-volume-tip-shadow');
	backdrop-filter: blur(12px) saturate(1.15);
	font-variant-numeric: tabular-nums;
	padding: 0.75rem 1.25rem;
	z-index: 30;
	.seek-tip__delta {
		font-size: 0.875rem;
		opacity: 0.75;
	}
	.seek-tip__time {
		font-size: 1.25rem;
		font-weight: 600;
		line-height: 1.2;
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
