<template>
	<div class="video-controller-container" @click.stop @dblclick.stop>
		<VideoTimeline @dragging="isTimelineDragging = $event" />

		<div class="video-menus">
			<VideoControllerSpace
				ref="leftControllerSpace"
				:tooltip-container="tooltipContainer"
				:disabled="isTimelineDragging"
			>
				<el-button :data-tooltip="tooltipPrev" text :disabled="!canPrev" @click.stop="handlePrev">
					<el-icon>
						<PlayNextIcon ref="prevIcon" direction="prev" />
					</el-icon>
				</el-button>
				<el-button :data-tooltip="tooltipPlayPause" text @click.stop="togglePlay">
					<el-icon>
						<PlayToggleIcon :play="!playerStore.isPlaying" />
					</el-icon>
				</el-button>
				<el-button :data-tooltip="tooltipNext" text :disabled="!canNext" @click.stop="handleNext">
					<el-icon>
						<PlayNextIcon ref="nextIcon" direction="next" />
					</el-icon>
				</el-button>
				<el-button
					:data-tooltip="tooltipBackToStart"
					text
					:disabled="playerStore.currentTime < 1"
					@click.stop="handleBackToStart"
				>
					<el-icon>
						<PlayStartIcon ref="startIcon" />
					</el-icon>
				</el-button>
				<VideoTime />
				<VideoVolume :data-tooltip="tooltipVolume" data-placement="top-start" :size="ICON_SIZE" />
			</VideoControllerSpace>

			<VideoControllerSpace
				ref="rightControllerSpace"
				:tooltip-container="tooltipContainer"
				:disabled="isTimelineDragging"
			>
				<!-- 剧集选择 -->
				<VideoEpisodes :popover-container="tooltipContainer" :disabled="isTimelineDragging" />
				<!-- 字幕选择 -->
				<VideoSubtitle
					v-if="playerStore.isSubtitleTrackUseable && playerStore.subtitleTracks.length"
					ref="subtitleRef"
					:popover-container="tooltipContainer"
					:disabled="isTimelineDragging"
				/>
				<!-- 自动播放开关 -->
				<el-switch
					:data-tooltip="tooltipAutoPlay"
					inactive-text="单播"
					active-text="连播"
					:active-value="true"
					:inactive-value="false"
					inline-prompt
					:model-value="playerStore.isAutoPlay"
					@update:model-value="playerStore.setIsAutoPlay($event as boolean)"
				></el-switch>
				<!-- 倍速选择 -->
				<el-button :data-tooltip="tooltipPlaybackRate" text @click.stop="playbackRateClickHandler">
					<el-icon>
						<PlaybackRateIcon ref="playbackRateIcon" :rate="playerStore.playbackRate" />
					</el-icon>
				</el-button>
				<!-- 截图 -->
				<el-button :data-tooltip="tooltipShot" text @click.stop="handleShot">
					<el-icon>
						<ScreenShotIcon ref="shotIcon" />
					</el-icon>
				</el-button>
				<!-- 全屏 -->
				<el-button :data-tooltip="tooltipFullscreen" text @click.stop="handleToggleFullscreen">
					<el-icon>
						<FullScreenToggleIcon :full-screen="playerStore.isFullScreen" />
					</el-icon>
				</el-button>
			</VideoControllerSpace>
		</div>

		<div ref="tooltipContainer" class="tooltip-container"></div>
	</div>
</template>

<script setup lang="ts">
import { usePlayerStore } from '@/stores/player';
import VideoTimeline from './VideoTimeline.vue';
import VideoTime from './VideoTime.vue';
import VideoVolume from './VideoVolume.vue';
import VideoControllerSpace from './VideoControllerSpace.vue';
import VideoEpisodes from './VideoEpisodes.vue';
import VideoSubtitle from './VideoSubtitle.vue';
import { KeyboardAction } from '@/keyboard/action';
import { getKeyboardActionText } from '@/keyboard/info';
import { usePlayerCommands } from '@/player/commands';

const ICON_SIZE = '1.5rem';
const playerStore = usePlayerStore();
const { canPrev, canNext, prev, next, shot, backToStart, togglePlay, toggleFullscreen } = usePlayerCommands();
const prevIcon = useTemplateRef('prevIcon');
const nextIcon = useTemplateRef('nextIcon');
const shotIcon = useTemplateRef('shotIcon');
const tooltipContainer = useTemplateRef('tooltipContainer');
const leftControllerSpace = useTemplateRef('leftControllerSpace');
const rightControllerSpace = useTemplateRef('rightControllerSpace');
const startIcon = useTemplateRef('startIcon');
const playbackRateIcon = useTemplateRef('playbackRateIcon');
const isTimelineDragging = ref(false);

/** 按钮文案统一在这里拼：模板只绑定结果，不拼字符串、不做条件判断 */
const tooltipPrev = computed(() => `上一个${getKeyboardActionText(KeyboardAction.Prev)}`);
const tooltipNext = computed(() => `下一个${getKeyboardActionText(KeyboardAction.Next)}`);
const tooltipPlayPause = computed(
	() => `${playerStore.isPlaying ? '暂停' : '播放'}${getKeyboardActionText(KeyboardAction.PlayPause)}`,
);
const tooltipBackToStart = computed(() => `回到开头${getKeyboardActionText(KeyboardAction.BackToStart)}`);
const tooltipVolume = computed(() => `音量（${playerStore.volume}）`);
const tooltipAutoPlay = computed(() => (playerStore.isAutoPlay ? '已开启自动连播' : '已关闭自动连播'));
const tooltipPlaybackRate = computed(() => `倍速（${playerStore.playbackRate}x）`);
const tooltipShot = computed(() => `截图${getKeyboardActionText(KeyboardAction.Shot)}`);
const tooltipFullscreen = computed(
	() => `${playerStore.isFullScreen ? '退出全屏' : '全屏'}${getKeyboardActionText(KeyboardAction.ToggleFullscreen)}`,
);

/** 全屏切换后浮层尺寸会变，等布局稳定再重算 tooltip/popover 位置 */
watch(
	() => playerStore.isFullScreen,
	() => {
		requestAnimationFrame(() => {
			leftControllerSpace.value?.updatePoppers();
			rightControllerSpace.value?.updatePoppers();
		});
	},
);

function handlePrev() {
	prevIcon.value?.trigger();
	void prev();
}

function handleNext() {
	nextIcon.value?.trigger();
	void next();
}

function handleShot() {
	shotIcon.value?.trigger();
	void shot();
}

function handleBackToStart() {
	startIcon.value?.trigger();
	backToStart();
}

function handleToggleFullscreen() {
	void toggleFullscreen();
}

function playbackRateClickHandler() {
	playbackRateIcon.value?.trigger();
	playerStore.togglePlaybackRate();
}
</script>

<style scoped lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;

.video-controller-container {
	--progress-height: 4px;
	width: 100%;
	padding-top: 1rem;
	color: map.get(token.$theme, 'l-9');
	background: linear-gradient(transparent, map.get(token.$theme, 'video-controller-dark'));
	:deep(.el-button) {
		&.is-disabled {
			opacity: 0.5;
			.el-icon {
				cursor: default;
				transform: none;
			}
		}
	}
	:deep(.el-icon) {
		cursor: pointer;
		font-size: v-bind('ICON_SIZE');
		transition: transform 0.3s ease;
		&:not(.no-hover):hover {
			transform: scale(1.1);
		}
	}
}

.video-menus {
	width: 100%;
	display: flex;
	flex-direction: row;
	flex-wrap: nowrap;
	justify-content: space-between;
	padding: 1rem;
	// 全屏下让开底部手势条，普通浏览器里 env() 取不到值时为 0
	padding-bottom: calc(1rem + env(safe-area-inset-bottom, 0px));
}

.tooltip-container {
	width: 100%;
	height: 0;
	white-space: nowrap;
	isolation: isolate;
	z-index: 100;
}
</style>
