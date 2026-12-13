<template>
	<div
		ref="videoTimelineRef"
		class="video-timeline"
		data-timeline
		@mouseenter="handleTrackMouseEnter"
		@mouseleave="handleTrackMouseLeave"
		@mousemove="handleTrackMouseMove"
		@click.stop="handleTrackClick"
	>
		<div
			ref="track"
			class="track"
			:class="{ 'in-track': status.mouseEnter || status.dragging, 'bar-persistent': persistentBar }"
		>
			<div class="line">
				<div
					v-for="item in bufferRatios"
					:key="`buffer-${item[0]}`"
					class="buffer"
					:style="{ '--start': `${item[0]}`, '--end': `${item[1]}` }"
				></div>
				<div class="runway"></div>
			</div>
			<div class="bar-wrap" :class="{ dragging: status.dragging }">
				<div class="bar" data-timeline-slider @pointerdown.stop="startDragging" @click.stop></div>
			</div>
			<el-tooltip
				ref="tooltip"
				:show-arrow="false"
				:append-to="videoTimelineRef || void 0"
				placement="top"
				:offset="30"
				:hide-after="0"
				:visible="tooltipVisible"
				:fallback-placements="['top']"
				:popper-options="tooltipPopperOptions"
				:virtual-ref="virtualTrigger"
				virtual-triggering
			>
				<template #content>
					<div class="timeline-tooltip" :class="{ 'is-time-only': !previewAvailable }">
						<div v-if="previewAvailable" class="timeline-tooltip__preview">
							<!-- 时间一变就进加载态：旧图留在原地会让人以为预览已经跟上了 -->
							<el-icon v-if="previewStatus.previewLoading" class="timeline-tooltip__loading" size="4rem">
								<PlayerLoading />
							</el-icon>
							<img v-else-if="previewSrc" :src="previewSrc" alt="" />
						</div>
						<div class="timeline-tooltip__time">{{ formatDuration(mouseTime) }}</div>
					</div>
				</template>
			</el-tooltip>
		</div>
		<Transition name="pointer">
			<div
				v-if="status.mouseEnter || status.dragging"
				class="pointer"
				:class="{ enter: status.mouseEnter, dragging: status.dragging }"
				:style="{ '--x': `${pointerPosition}px` }"
			>
				<el-icon class="pointer__icon pointer__icon--top" size=".75rem">
					<Pointer direction="bottom" />
				</el-icon>
				<el-icon class="pointer__icon pointer__icon--bottom" size=".75rem">
					<Pointer />
				</el-icon>
			</div>
		</Transition>
	</div>
</template>

<script setup lang="ts">
import type { Measurable } from 'element-plus';
import { usePlayerStore } from '@/stores/player';
import { formatDuration } from '@/utils/duration';
import { getTimelineRatio } from '@/video/timeline';
import { useTimelinePreview } from '@/video/hooks/useTimelinePreview';
import { getPlayerDriver } from '@/player/commands';
import { useDebounceFn, useEventListener } from '@vueuse/core';
import { useCoarsePointer } from '@/utils/device';

const emit = defineEmits<{
	(e: 'dragging', value: boolean): void;
}>();

let isSyncCurrentTime = true;
let isMouseInTrack = false;
let tooltipFrame: number | null = null;
const videoTimelineRef = useTemplateRef('videoTimelineRef');
const track = useTemplateRef('track');
const tooltip = useTemplateRef('tooltip');
const status = useVueStatusRef('mouseEnter', 'dragging');
const playerStore = usePlayerStore();
/**
 * 触屏上只要控制栏在场，滑块就常驻。
 *
 * 手机上第一次点出来的工具栏里如果看不到滑块，用户根本不知道进度条可以拖；
 * 而 24×12 的滑块藏在 hover 里，触屏永远等不到那次 hover。鼠标端保持原样。
 * 常驻态走的就是展开态那套样式（轨道加粗 + 滑块带悬停高亮），不另做一套素的。
 */
const isTouch = useCoarsePointer();
const persistentBar = computed(() => isTouch.value && playerStore.isControllerActive);
const currentTime = ref(playerStore.currentTime);
const mouseTime = ref(0);
const pointerPosition = ref(0);
const mousePosition = { x: 0, y: 0 };
const virtualTrigger: Measurable = {
	getBoundingClientRect: () => new DOMRect(mousePosition.x, mousePosition.y),
};
const tooltipPopperOptions = {
	strategy: 'fixed' as const,
	modifiers: [{ name: 'preventOverflow', options: { mainAxis: true } }],
};
/**
 * 预览图在桌面由时间轴自己请求（`useTimelinePreview` 只服务这一处，不上抛）；
 * 触屏交给屏幕中间的 `VideoSeekPreview`，所以这里连同 tooltip 一起关掉。
 */
const previewAvailable = computed(() => playerStore.isPreviewAvailable && !isTouch.value);
/**
 * 触屏不显示滑块浮层。
 *
 * 手机上一是 hover 根本等不到，二是拖动时手指正压在轨道上，浮层挡住的恰好是要看的位置；
 * 触屏的进度提示统一交给屏幕中间的 `VideoSeekPreview`（时间 + 预览图）。
 */
const tooltipVisible = computed(() => !isTouch.value && (status.mouseEnter || status.dragging));
const {
	previewSrc,
	status: previewStatus,
	handleHoverTime,
	handleHoverEnd,
} = useTimelinePreview({
	getPreviewImage: () => getPlayerDriver()?.getPreviewImage,
	source: () => playerStore.videoPath,
	enabled: previewAvailable,
	// 拖动中手一停才取一张：逐帧取图要服务端跟着转封装，代价远大于收益
	getDragging: () => status.dragging,
});
const bufferRatios = computed(() => {
	return playerStore.buffer.map(([startTime, endTime]) => [getRatio(startTime), getRatio(endTime)]);
});
/**
 * 进度条当前显示的位置。
 *
 * 遮罩横滑与触屏拖拽滑块时 `seekPreviewTime` 有值，滑块跟着手指走；松手后它被清空，
 * 退回真实的播放进度。手势只写这个值（不写 `currentTime`），拖动过程中不会触发 seek。
 */
const displayTime = computed(() => playerStore.seekPreviewTime ?? currentTime.value);
const runwayRatio = computed(() => getRatio(displayTime.value));

watch(
	() => playerStore.currentTime,
	(newTime) => {
		if (isSyncCurrentTime) {
			currentTime.value = newTime;
		}
	},
	{ flush: 'sync' },
);

watch(
	() => status.dragging,
	(value) => emit('dragging', value),
	{ immediate: true, flush: 'sync' },
);

useEventListener(window, 'pointermove', updateDragging);
useEventListener(window, 'mousemove', handleTrackMouseMove);
useEventListener(window, 'pointerup', stopDragging);
useEventListener(window, 'pointercancel', stopDragging);
useEventListener(window, 'blur', () => stopDragging());

onBeforeUnmount(() => {
	if (tooltipFrame !== null) {
		cancelAnimationFrame(tooltipFrame);
		tooltipFrame = null;
	}
	// 拖拽提交有 500ms 延迟，卸载时必须取消：否则关闭播放器后仍会 seek 并重新 play
	setCurrentTimeDebounce.cancel();
	trackMouseEnterDebounce.cancel();
	trackMouseLeaveDebounce.cancel();
	stopDragging();
});

/**
 * 拖拽/点击前的播放意图。
 *
 * 拖动期间必须先暂停，提交时只能恢复到"拖动前"的状态：暂停下顺手起播会持续拉流，
 * 服务端就会为这段无关播放不断生成分片。
 */
let resumeAfterSeek = false;

function beginSeekSession() {
	resumeAfterSeek = playerStore.isPlaying;
}

const setCurrentTimeDebounce = useDebounceFn(async (time: number) => {
	playerStore.seek(time);
	if (resumeAfterSeek) {
		await nextTick();
		playerStore.play();
	}
	isSyncCurrentTime = true;
}, 500);

const trackMouseEnterDebounce = useDebounceFn((event: MouseEvent) => {
	updateHoverTime(event);
	status.onMouseEnter();
}, 100);
const trackMouseLeaveDebounce = useDebounceFn(() => {
	status.offMouseEnter();
	if (!status.dragging) {
		handleHoverEnd();
	}
}, 100);

function handleTrackMouseEnter(event: MouseEvent) {
	isMouseInTrack = true;
	trackMouseLeaveDebounce.cancel();
	trackMouseEnterDebounce(event);
}

function handleTrackMouseLeave() {
	isMouseInTrack = false;
	trackMouseEnterDebounce.cancel();
	trackMouseLeaveDebounce();
}

function seek(time: number) {
	isSyncCurrentTime = false;
	currentTime.value = time;
	playerStore.pause();
	setCurrentTimeDebounce(time);
}

function getRatio(time: number) {
	const duration = playerStore.duration;
	const ratio = duration > 0 && Number.isFinite(duration) ? time / duration : 0;
	return `${Math.min(Math.max(ratio, 0), 1) * 100}%`;
}

function getPointerTime(event: MouseEvent | PointerEvent) {
	if (!track.value) {
		return null;
	}
	const rect = track.value.getBoundingClientRect();
	const ratio = getTimelineRatio(event.clientX, rect.left, rect.width);
	if (ratio === null) {
		return null;
	}
	const timelineRect = videoTimelineRef.value?.getBoundingClientRect();
	if (timelineRect) {
		pointerPosition.value = rect.left - timelineRect.left + ratio * rect.width;
	}
	if (status.dragging) {
		mousePosition.x = event.clientX;
	} else {
		mousePosition.x = rect.left + ratio * rect.width;
	}
	mousePosition.y = rect.bottom;
	updateTooltipPosition();
	if (!Number.isFinite(playerStore.duration) || playerStore.duration <= 0) {
		return null;
	}
	const time = ratio * playerStore.duration;
	mouseTime.value = time;
	return time;
}

function updateTooltipPosition() {
	if (tooltipFrame !== null) {
		return;
	}
	tooltipFrame = requestAnimationFrame(() => {
		tooltipFrame = null;
		tooltip.value?.updatePopper();
	});
}

function handleTrackMouseMove(event: MouseEvent) {
	if ((!status.mouseEnter || !isMouseInTrack) && !status.dragging) {
		return;
	}
	updateHoverTime(event);
}

function updateHoverTime(event: MouseEvent | PointerEvent) {
	const time = getPointerTime(event);
	if (time !== null) {
		handleHoverTime(time);
	}
}

function handleTrackClick(event: MouseEvent) {
	if (event.target instanceof Element && event.target.closest('[data-timeline-slider]')) {
		return;
	}
	const time = getPointerTime(event);
	if (time !== null) {
		beginSeekSession();
		seek(time);
	}
}

function startDragging(event: PointerEvent) {
	if (event.button !== 0) {
		return;
	}
	event.preventDefault();
	status.onDragging();
	beginSeekSession();
	updateDragging(event);
}

function updateDragging(event: PointerEvent) {
	if (!status.dragging) {
		return;
	}
	const time = getPointerTime(event);
	if (time !== null) {
		seek(time);
		// 触屏的进度提示在屏幕中间（`VideoSeekPreview`），位置经 store 共享；
		// 桌面继续用滑块上方的 tooltip，两边不重复渲染
		if (isTouch.value) {
			playerStore.setSeekPreviewTime(time);
		}
	}
}

function stopDragging(event?: PointerEvent) {
	if (!status.dragging) {
		return;
	}
	if (event?.type === 'pointerup') {
		updateDragging(event);
	}
	status.offDragging();
	// 松手交回真实进度：中间浮层靠这次清空开始计时淡出
	if (isTouch.value) {
		playerStore.setSeekPreviewTime(null);
	}
	if (!status.mouseEnter) {
		handleHoverEnd();
	}
}
</script>

<style scoped lang="scss">
@use 'sass:map';
@use '@/scss/mixin/device.scss' as device;
@use '@/scss/token.scss' as token;

.video-timeline {
	--bar-height: 12px;
	--bar-width: 24px;
	--progress-sale: 2;
	--pointer-gap: 5px;
	/* 命中区向上扩展的高度；视觉轨道仍保持 --progress-height，不增加占位 */
	--timeline-hit-area: 24px;

	@mixin bar-active {
		transform: translate(-50%, -50%) scale(1, calc(1 / var(--progress-sale)));
		opacity: 1;
	}
	@mixin bar-hover {
		background-color: map.get(token.$theme, 'video-timeline-runway-bg');
		outline-color: rgba(#fff, 0.92);
		box-shadow:
			0 0 0 4px rgba(#fff, 0.18),
			0 2px 8px rgba(#000, 0.32);
	}

	width: 100%;
	height: calc(var(--progress-height) * var(--progress-sale));
	display: flex;
	flex-direction: row;
	align-items: flex-end;
	justify-content: center;
	background-color: transparent;
	position: relative;
	cursor: pointer;
	/* 扩大命中区后，触摸拖动应操作进度而不是滚动页面 */
	touch-action: none;

	/**
	 * 透明命中层：把鼠标触发范围向上扩到 24px，时间跟随、预览与点击定位都按同一范围生效。
	 *
	 * 必须挂在根节点而不是 `.track` 上：`.track` hover 时会 scaleY，
	 * 挂在里面会让命中区跟着放大，离开时需要多移动一倍距离。
	 */
	&::before {
		content: '';
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		height: var(--timeline-hit-area);
	}
	.track {
		cursor: pointer;
		width: calc(100% - var(--bar-width) - 2px);
		height: calc(var(--progress-height) * var(--progress-sale));
		transition: transform 0.3s ease;
		transform-origin: bottom center;
		position: relative;
		z-index: 2;
		/**
		 * 「展开态」：鼠标悬停、拖动中、以及触屏常态（`bar-persistent`）共用同一套。
		 *
		 * 触屏等不到 hover，但也不该为此再维护一套更素的样式——直接沿用展开态，
		 * 轨道加粗、滑块与悬停时一模一样。
		 */
		&:hover,
		&.in-track,
		&.bar-persistent {
			transform: scaleY(var(--progress-sale));
			.line {
				border-radius: calc(var(--progress-height) * var(--progress-sale) / 2) /
					calc(var(--progress-height) / 2);
			}
			.bar,
			.bar-wrap.dragging .bar {
				@include bar-active;
			}
		}
		// 触屏常驻连高亮一起给足（这就是「展开后」的样子）；桌面悬停仍是原来的朴素滑块，
		// 高亮只在指针压到滑块本体时出现
		&.bar-persistent .bar {
			@include bar-hover;
		}
		.line {
			width: 100%;
			height: var(--progress-height);
			background-color: map.get(token.$theme, 'video-timeline-bg');
			position: absolute;
			left: 0;
			bottom: 0;
			border-radius: calc(var(--progress-height) / 2);
			transition: border-radius 0.3s ease;
			overflow: hidden;
		}
		.buffer,
		.runway {
			position: absolute;
			top: 0;
			left: 0;
		}
		.buffer {
			width: calc(var(--end) - var(--start));
			height: 100%;
			background-color: map.get(token.$theme, 'video-timeline-buffer-bg');
			left: var(--start);
		}
		.runway {
			width: v-bind('runwayRatio');
			height: 100%;
			background-color: map.get(token.$theme, 'video-timeline-runway-bg');
		}
		.bar-wrap {
			width: var(--bar-width);
			height: var(--bar-height);
			position: absolute;
			top: 50%;
			left: v-bind('runwayRatio');
			transform: translateY(calc(var(--progress-height) * (var(--progress-sale) - 1) / 2));
			&.dragging {
				.bar {
					@include bar-active;
					@include bar-hover;
					transform: translate(-50%, -50%);
				}
			}
		}
		.bar {
			width: 100%;
			height: 100%;
			background-color: map.get(token.$theme, 'video-timeline-bar-color');
			border-radius: 4px;
			outline: 2px solid transparent;
			transform: translate(-50%, -50%) scale(0, 0);
			transform-origin: center center;
			opacity: 0;
			transition:
				transform 0.3s ease,
				opacity 0.3s ease,
				background-color 0.2s ease,
				outline-color 0.2s ease,
				outline-width 0.2s ease,
				box-shadow 0.2s ease;
			&:hover {
				@include bar-hover;
			}
		}
	}
	.pointer {
		pointer-events: none;
		width: 0px;
		height: var(--progress-height);
		background-color: transparent;
		position: absolute;
		left: var(--x);
		bottom: 0;
		color: map.get(token.$theme, 'video-timeline-runway-bg');
		transition: height 0.3s ease;
		z-index: 1;
		&__icon {
			pointer-events: none;
			position: absolute;
			left: 0;
		}
		&__icon--top {
			bottom: calc(100% + var(--pointer-gap));
			transform: translateX(-50%);
		}
		&__icon--bottom {
			top: calc(100% + var(--pointer-gap));
			transform: translateX(-50%);
		}
		&.enter,
		&.dragging {
			height: calc(var(--progress-height) * var(--progress-sale));
		}
	}
}

.pointer-enter-active {
	animation: pop-in 0.25s ease-out;
}
.pointer-leave-active {
	animation: pop-out 0.18s ease-in forwards;
}

.timeline-tooltip {
	width: 160px;
	&.is-time-only {
		width: auto;
	}
	&__preview {
		width: 100%;
		aspect-ratio: 16 / 9;
		display: flex;
		align-items: center;
		justify-content: center;
		margin-bottom: 6px;
		background-color: map.get(token.$theme, 'video-timeline-bg');
		border-radius: 4px;
		overflow: hidden;
		img {
			width: 100%;
			height: 100%;
			object-fit: contain;
		}
	}
	&__time {
		text-align: center;
		font-variant-numeric: tabular-nums;
	}
}

@keyframes pop-in {
	0% {
		transform: scale(0.6);
		opacity: 0;
	}
	70% {
		transform: scale(1.05);
		opacity: 1;
	}
	100% {
		transform: scale(1);
	}
}
@keyframes pop-out {
	0% {
		transform: scale(1);
		opacity: 1;
	}
	100% {
		transform: scale(0.6);
		opacity: 0;
	}
}

/**
 * 触屏再细一档。
 *
 * 展开态没有 hover 那一瞬间的参照，8px 的轨道在手机上显得笨重：
 * 2px × `--progress-sale`(2) = 4px 轨道，滑块 10px / 2 = 5px，仍是「滑块略粗于轨道」的常规比例。
 * 桌面保持 4px / 8px 不变。
 */
@include device.coarse-pointer {
	.video-timeline {
		--progress-height: 2px;
		--bar-height: 10px;
	}
}
</style>
