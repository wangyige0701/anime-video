<template>
	<div class="video-controller-container" @click.stop @dblclick.stop>
		<VideoTimeline @dragging="setTimelineDragging" />

		<div class="video-menus">
			<VideoControllerSpace
				ref="leftControllerSpace"
				:tooltip-container="tooltipContainer"
				:size="spaceSize"
				:disabled="status.isTimelineDragging"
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
					v-if="!compact"
					:data-tooltip="tooltipBackToStart"
					text
					:disabled="playerStore.currentTime < 1"
					@click.stop="handleBackToStart"
				>
					<el-icon>
						<PlayStartIcon ref="startIcon" />
					</el-icon>
				</el-button>
				<VideoTime v-if="!compact" />
				<VideoVolume
					v-if="!compact"
					:data-tooltip="tooltipVolume"
					data-placement="top-start"
					:size="ICON_SIZE"
				/>
			</VideoControllerSpace>

			<VideoControllerSpace
				ref="rightControllerSpace"
				:tooltip-container="tooltipContainer"
				:size="spaceSize"
				:disabled="status.isTimelineDragging"
			>
				<!--
					选集、字幕在竖屏小窗口里收起来：宽度只够放「上一集 / 播放 / 下一集 / 全屏」，
					这些面板全屏后才有展开的空间（选集此时改从右侧滑出）
				-->
				<VideoEpisodes
					v-if="!compact"
					:popover-container="tooltipContainer"
					:disabled="status.isTimelineDragging"
				/>
				<!-- 字幕选择 -->
				<VideoSubtitle
					v-if="!compact && playerStore.isSubtitleTrackUseable && playerStore.subtitleTracks.length"
					:popover-container="tooltipContainer"
					:disabled="status.isTimelineDragging"
				/>
				<!-- 自动播放开关 -->
				<el-switch
					v-if="!compact"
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
				<el-button
					v-if="!compact"
					:data-tooltip="tooltipPlaybackRate"
					text
					@click.stop="playbackRateClickHandler"
				>
					<el-icon>
						<PlaybackRateIcon ref="playbackRateIcon" :rate="playerStore.playbackRate" />
					</el-icon>
				</el-button>
				<!-- 截图 -->
				<el-button v-if="!compact" :data-tooltip="tooltipShot" text @click.stop="handleShot">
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
import { useMobileWidth } from '@/utils/device';

const ICON_SIZE = '1.5rem';
const playerStore = usePlayerStore();

/**
 * 竖屏小窗口的精简控制栏。
 *
 * 竖屏 360~430px 放不下完整一套（11 个按钮 + 时间码 + 连播开关约 585px），
 * `flex-wrap: nowrap` 只会把内容裁掉。小窗口只剩上一集 / 播放 / 下一集 / 全屏——
 * 换集与暂停是唯一的高频动作。
 *
 * 选集在小窗口里不提供：它全屏后才从右侧滑出，小窗口没有它的位置。
 * 安卓全屏会转横屏，宽度超过断点后 `compact` 自然为 false，全部控件随之恢复。
 */
const compact = useMobileWidth();
const spaceSize = computed(() => (compact.value ? 4 : 20));
const { canPrev, canNext, prev, next, shot, backToStart, togglePlay, toggleFullscreen } = usePlayerCommands();
const prevIcon = useTemplateRef('prevIcon');
const nextIcon = useTemplateRef('nextIcon');
const shotIcon = useTemplateRef('shotIcon');
const tooltipContainer = useTemplateRef('tooltipContainer');
const leftControllerSpace = useTemplateRef('leftControllerSpace');
const rightControllerSpace = useTemplateRef('rightControllerSpace');
const startIcon = useTemplateRef('startIcon');
const playbackRateIcon = useTemplateRef('playbackRateIcon');
const status = useVueStatusRef('isTimelineDragging');

/** 时间轴只回传布尔值，这里翻译成 on/off */
function setTimelineDragging(value: boolean) {
	if (value) {
		status.onIsTimelineDragging();
		return;
	}
	status.offIsTimelineDragging();
}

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
@use '@/scss/mixin/device.scss' as device;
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
}

/**
 * 图标尺寸只作用于按钮行（`.video-menus`），**不能**写到 `.video-controller-container` 上。
 *
 * 选集/字幕的 popover 通过 `:append-to` 挂在控制器里的 `.tooltip-container`（全屏时只有
 * 播放器子树可见），容器级选择器会一起命中弹层里的图标：折叠面板的展开箭头被撑到 24px
 * 还带上 `scale(1.1)` 的 hover，看上去就是几个巨大的箭头。弹层内容只认自己的样式。
 */
.video-menus {
	:deep(.el-icon) {
		cursor: pointer;
		font-size: v-bind('ICON_SIZE');
		transition: transform 0.3s ease;
		&:hover {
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

/**
 * 窄屏（竖屏手机）。
 *
 * 控件数量已经在脚本侧筛过，这里只收紧剩余的尺寸：图标缩小一档、
 * 按钮内边距从 Element Plus 默认的 `8px 15px` 收到 `6px`、
 * 时间码降一档字号。三者合起来给左右两组腾出足够空间，无需换行。
 */
@include device.mobile {
	.video-controller-container {
		padding-top: 0.5rem;

		:deep(.el-button) {
			padding: 6px;
		}

		// 时间码是弹性布局里唯一允许被压缩的文字，不设下限
		:deep(.video-time) {
			min-width: 0;
			font-size: 0.75rem;
		}
	}

	.video-menus {
		padding: 8px #{token.$mobile-padding};
		padding-bottom: calc(8px + env(safe-area-inset-bottom, 0px));

		// 同样只作用于按钮行，弹层图标不受影响（原因见上方注释）
		:deep(.el-icon) {
			font-size: 1.25rem;
		}
	}
}

/**
 * 触屏再压一档高度。
 *
 * 横屏全屏宽度超过窄屏断点，走的是桌面那套 1rem 留白：手机上这一整条空白正好压在画面上，
 * 而按钮本身只有 24px。这里只收纵向留白，横向保持各形态原值（竖屏仍是 $mobile-padding）。
 */
@include device.coarse-pointer {
	.video-controller-container {
		padding-top: 0.25rem;
	}

	.video-menus {
		padding-top: 6px;
		padding-bottom: calc(6px + env(safe-area-inset-bottom, 0px));
	}
}
</style>
