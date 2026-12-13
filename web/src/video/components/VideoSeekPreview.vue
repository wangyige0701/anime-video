<template>
	<Transition name="seek-preview">
		<div v-if="status.visible" class="seek-preview">
			<div v-if="previewAvailable" class="seek-preview__frame">
				<!-- 和桌面 tooltip 一致：时间一变就进加载态，图到了才换 -->
				<el-icon v-if="previewStatus.previewLoading" class="seek-preview__loading" size="3rem">
					<PlayerLoading />
				</el-icon>
				<img v-else-if="previewSrc" class="seek-preview__image" :src="previewSrc" alt="" />
			</div>
			<span class="seek-preview__time">{{ timeText }}</span>
		</div>
	</Transition>
</template>

<script setup lang="ts">
import { usePlayerStore } from '@/stores/player';
import { getPlayerDriver } from '@/player/commands';
import { formatDuration } from '@/utils/duration';
import { useTimelinePreview } from '@/video/hooks/useTimelinePreview';

/**
 * 请求延迟。
 *
 * 手指连续移动时不取图：拖一下就要服务端转封装一段分片，代价远大于收益。
 * 450ms 大约等于「手停住、眼睛开始看」的那一刻。
 */
const PREVIEW_DELAY = 450;
/** 松手后保留一段时间再淡出：跳转提交有 500ms 延迟，立刻消失会让人以为没生效 */
const HIDE_DELAY = 700;

const playerStore = usePlayerStore();
const status = useVueStatusRef('visible');
const displayTime = ref(0);
let hideTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * 触屏上预览图挂在中间浮层，滑块自身不再请求。
 *
 * 两个入口（遮罩横滑、拖拽滑块）都把目标时间写进 `playerStore.seekPreviewTime`，
 * 这里只认这一份状态：谁写的都一样，不需要各自再复制一套取图逻辑。
 */
const previewAvailable = computed(() => playerStore.isPreviewAvailable);
const dragging = computed(() => playerStore.seekPreviewTime !== null);
const timeText = computed(() => formatDuration(displayTime.value, playerStore.duration));

const {
	previewSrc,
	status: previewStatus,
	handleHoverTime,
	handleHoverEnd,
	reset,
} = useTimelinePreview({
	getPreviewImage: () => getPlayerDriver()?.getPreviewImage,
	source: () => playerStore.videoPath,
	enabled: previewAvailable,
	debounce: PREVIEW_DELAY,
	dragDebounce: PREVIEW_DELAY,
	// 浮层只服务拖动场景，计时器里没有 hover 与拖动的区别
	getDragging: () => true,
});

watch(
	() => playerStore.seekPreviewTime,
	(time) => {
		if (time === null) {
			// 松手：不再取新图，留着最后一帧等淡出
			handleHoverEnd();
			scheduleHide();
			return;
		}
		if (!status.visible) {
			// 上一次淡出时留下的图不要带进新一轮：先清空，取到新图再换上来
			reset();
		}
		cancelHide();
		displayTime.value = time;
		status.onVisible();
		handleHoverTime(time);
	},
	{ flush: 'sync' },
);

/**
 * 开始播放就收起。
 *
 * 还在拖动时不收（遮罩横滑时视频仍在播，收掉就只剩一块黑屏）；
 * 松手后恢复播放则立刻消失——这块提示盖着的正是画面正中。
 */
watch(
	() => playerStore.isPlaying,
	(playing) => {
		if (playing && !dragging.value) {
			hide();
		}
	},
);

function scheduleHide() {
	cancelHide();
	hideTimer = setTimeout(() => {
		hideTimer = null;
		hide();
	}, HIDE_DELAY);
}

function cancelHide() {
	if (hideTimer !== null) {
		clearTimeout(hideTimer);
		hideTimer = null;
	}
}

function hide() {
	cancelHide();
	status.offVisible();
	handleHoverEnd();
}

onBeforeUnmount(() => {
	cancelHide();
});
</script>

<style scoped lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;

.seek-preview {
	--preview-width: min(38vw, 11rem);

	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 0.375rem;
	position: absolute;
	top: 50%;
	left: 50%;
	transform: translate(-50%, -50%);
	pointer-events: none;
	padding: 0.5rem;
	background: map.get(token.$theme, 'video-volume-tip-bg');
	color: map.get(token.$theme, 'l-9');
	border: 1px solid map.get(token.$theme, 'video-volume-tip-border');
	border-radius: token.$radius-base;
	box-shadow: map.get(token.$theme, 'video-volume-tip-shadow');
	backdrop-filter: blur(12px) saturate(1.15);
	z-index: 30;

	&__frame {
		width: var(--preview-width);
		aspect-ratio: 16 / 9;
		display: flex;
		align-items: center;
		justify-content: center;
		overflow: hidden;
		background-color: map.get(token.$theme, 'video-timeline-bg');
		border-radius: 4px;
	}

	&__image {
		width: 100%;
		height: 100%;
		object-fit: contain;
	}

	&__loading {
		color: map.get(token.$theme, 'l-7');
	}

	&__time {
		font-size: 1.125rem;
		font-weight: 600;
		line-height: 1.2;
		font-variant-numeric: tabular-nums;
	}
}

.seek-preview-enter-active,
.seek-preview-leave-active {
	transition:
		opacity 0.16s ease-out,
		transform 0.2s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.seek-preview-enter-from,
.seek-preview-leave-to {
	opacity: 0;
	transform: translate(-50%, calc(-50% + 6px)) scale(0.96);
}
</style>
