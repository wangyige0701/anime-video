<template>
	<div class="video-player-container">
		<!-- poster 必须给：Android WebView 会给没有 poster 的 video 画默认的大播放按钮占位图 -->
		<video ref="video" class="video-target" :poster="TRANSPARENT_POSTER" playsinline preload="metadata"></video>
		<div v-if="playerStore.isLoading" class="video-loading">
			<el-icon size="8rem">
				<PlayerLoading />
			</el-icon>
		</div>
	</div>
</template>

<script setup lang="ts">
import { useEventListener } from '@vueuse/core';
import { createPromise, isUndefined } from '@wang-yige/utils';
import { usePlayerStore } from '@/stores/player';
import { registerPlayerDriver, usePlayerCommands } from '@/player/commands';
import { playerPlatform } from '@/player/platform';
import { createMediaTransport, type MediaTransport } from '@/player/transport/html5';
import { useHlsImagePreview } from '@/video/hooks/useHlsImagePreview';

const props = defineProps<{
	container?: HTMLElement;
}>();

/**
 * 透明占位图（1×1 PNG）。
 *
 * Android WebView 会给**没有 poster** 的 `<video>` 画一张默认占位图——一个很大的播放按钮，
 * 加载期间压在画面上，和播放器自己的加载动画叠在一起。`poster=""` 会被浏览器忽略，
 * 只能给一张真正透明的图；原生壳另外重写了 `WebChromeClient.getDefaultVideoPoster()`，
 * 两道保险覆盖「页面更新了但壳没更新」和「壳更新了但页面是旧缓存」两种情况。
 */
const TRANSPARENT_POSTER =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=';

let transport: MediaTransport | null = null;
let isMetadataLoaded = false;
let isSyncingCurrentTime = false;
let pendingCurrentTime: number | undefined;
let sourceVersion = 0;
let playRequestVersion = 0;
let bufferSyncFrame: number | null = null;
let endHandled = false;
const END_THRESHOLD = 0.25;
const { promise: initialized, resolve: resolveInitialized, reject: rejectInitialized } = createPromise<void>();
const playerStore = usePlayerStore();
const commands = usePlayerCommands();
const video = useTemplateRef('video');
const status = useVueStatusRef('canplay');
const { getPreviewImage, reset: resetPreviewPlayer } = useHlsImagePreview({
	getHls: () => transport?.getHls() ?? null,
	getDuration: () => video.value?.duration,
	getSourceVersion: () => sourceVersion,
	initialized,
});

/**
 * 切换播放源。
 *
 * 元数据就绪前的进度暂存到 `pendingCurrentTime`；异步等待传输层就绪后必须核对
 * `sourceVersion`，较早一次切换不能覆盖新结果。
 */
watch(
	() => playerStore.videoPath,
	async (path) => {
		const currentSourceVersion = ++sourceVersion;
		// 与版本号同步：上一源的在途回调必须立刻失效，不能等新源就绪
		transport?.invalidate();
		resetPreviewPlayer();
		status.offCanplay();
		playerStore.setPreviewAvailable(false);
		endHandled = false;
		isMetadataLoaded = false;
		pendingCurrentTime = normalizeCurrentTime(playerStore.currentTime);
		playerStore.resetBuffer();
		playerStore.setLoading(Boolean(path));
		playerStore.resetSubtitleTrackUseable();

		if (!path) {
			pendingCurrentTime = void 0;
			transport?.clear();
			playerStore.pause();
			return;
		}
		video.value?.pause();

		try {
			await initialized;
		} catch {
			if (currentSourceVersion === sourceVersion) {
				playerStore.setLoading(false);
				playerStore.pause();
			}
			return;
		}
		if (currentSourceVersion !== sourceVersion) {
			return;
		}
		if (!transport?.load(path)) {
			playerStore.setLoading(false);
			playerStore.pause();
		}
	},
	{ immediate: true, flush: 'sync' },
);

watch(
	() => playerStore.currentTime,
	(currentTime) => {
		if (!isSyncingCurrentTime) {
			seek(currentTime);
		}
	},
	{ flush: 'sync' },
);

watch(
	() => playerStore.isPlaying,
	() => {
		void playState();
	},
);

watch(
	() => playerStore.volume,
	(volume) => applyVolume(volume),
	{ immediate: true, flush: 'sync' },
);

watch(
	() => playerStore.playbackRate,
	(rate) => {
		if (video.value) {
			video.value.playbackRate = rate;
		}
	},
	{ immediate: true, flush: 'sync' },
);

watch(
	[() => playerStore.subtitleTrackId, () => playerStore.isSubtitleTrackUseable, () => status.canplay],
	([id, useable, canplay]) => {
		if (!canplay) {
			return;
		}
		transport?.applySubtitleTrack(id, useable);
	},
	{ immediate: true, flush: 'sync' },
);

function seek(currentTime: number) {
	const time = normalizeCurrentTime(currentTime);
	if (!isMetadataLoaded || !video.value) {
		pendingCurrentTime = time;
		return;
	}
	video.value.currentTime = time;
}

/** 截图能力注册在命令层，提示文案与挂载目标留在组件 */
async function shot() {
	const appendTo = (playerStore.isFullScreen ? props.container : document.body) || document.body;
	try {
		if (!transport) {
			throw new Error('播放器未就绪');
		}
		await transport.shot();
		ElMessage.success({ message: '截图已复制到剪贴板', appendTo });
	} catch (error) {
		ElMessage.error({ message: getErrorMessage(error, '截图失败'), appendTo });
	}
}

function applyPendingCurrentTime() {
	if (isUndefined(pendingCurrentTime) || !video.value) {
		return;
	}
	const duration = video.value.duration;
	const maxTime = Number.isFinite(duration) ? duration : pendingCurrentTime;
	video.value.currentTime = Math.min(pendingCurrentTime, maxTime);
	pendingCurrentTime = void 0;
}

function normalizeCurrentTime(time: number) {
	return Number.isFinite(time) ? Math.max(time, 0) : 0;
}

function applyVolume(volume = playerStore.volume) {
	if (video.value) {
		const volumePercent = Number.isFinite(volume) ? Math.min(Math.max(volume, 0), 100) : 100;
		video.value.volume = volumePercent / 100;
	}
}

function scheduleBufferedRangesSync() {
	if (bufferSyncFrame !== null) {
		return;
	}
	bufferSyncFrame = requestAnimationFrame(() => {
		bufferSyncFrame = null;
		const buffered = video.value?.buffered;
		playerStore.resetBuffer();
		if (!buffered) {
			return;
		}
		for (let index = 0; index < buffered.length; index++) {
			playerStore.setBuffer(buffered.start(index), buffered.end(index));
		}
	});
}

async function playState() {
	const requestVersion = ++playRequestVersion;
	if (!video.value || !playerStore.videoPath) {
		playerStore.pause();
		return;
	}
	try {
		await initialized;
	} catch {
		if (requestVersion === playRequestVersion) {
			playerStore.pause();
		}
		return;
	}
	await nextTick();
	if (requestVersion !== playRequestVersion || !video.value || !playerStore.videoPath) {
		return;
	}
	if (playerStore.isPlaying) {
		if (!isMetadataLoaded || !video.value.paused) {
			return;
		}
		try {
			await video.value.play();
		} catch (error) {
			if (requestVersion === playRequestVersion) {
				playerStore.pause();
				ElMessage.error(getErrorMessage(error, '视频播放失败'));
			}
			return;
		}
		if (requestVersion !== playRequestVersion && !playerStore.isPlaying) {
			video.value.pause();
		}
	} else {
		video.value.pause();
	}
}

function handleTimeUpdate() {
	const el = video.value;
	if (el && el.currentTime !== playerStore.currentTime) {
		isSyncingCurrentTime = true;
		playerStore.seek(el.currentTime || 0);
		isSyncingCurrentTime = false;
	}
}

function handleLoadedMetadata() {
	const el = video.value;
	if (!el) {
		return;
	}
	if (!playerStore.isSupportedHls && transport) {
		// 原生 HLS 由浏览器解析字幕轨道，传输层只负责读取
		playerStore.setSubtitleTracks(transport.readNativeSubtitleTracks());
	}
	isMetadataLoaded = true;
	playerStore.setDuration(el.duration);
	applyPendingCurrentTime();
	scheduleBufferedRangesSync();
	void playState();
}

function handleLoadStart() {
	playerStore.setLoading(Boolean(playerStore.videoPath));
}

function handleError() {
	playerStore.setLoading(false);
	playerStore.pause();
	ElMessage.error(video.value?.error?.message || '视频播放错误');
}

function handleEnded() {
	playerStore.setLoading(false);
	playerStore.pause();
	playerStore.clearSeekStorage();
	commands.autoNext();
}

function isAtEnd() {
	const el = video.value;
	return Boolean(
		el && Number.isFinite(el.duration) && el.duration > 0 && el.currentTime >= el.duration - END_THRESHOLD,
	);
}

/** 结束检测：自动连播由命令层处理，最后一集结束时退出全屏 */
function finishPlayback() {
	if (endHandled) {
		return;
	}
	endHandled = true;
	const hasNext = commands.canNext.value;
	handleEnded();
	if (!hasNext && playerPlatform.fullscreen.isActive()) {
		void playerPlatform.fullscreen.exit();
	}
}

function handleSeeked() {
	scheduleBufferedRangesSync();
	if (isAtEnd()) {
		finishPlayback();
	} else {
		endHandled = false;
	}
}

useEventListener(video, 'timeupdate', handleTimeUpdate);
useEventListener(video, 'loadedmetadata', () => {
	handleLoadedMetadata();
	status.onCanplay();
});
useEventListener(video, 'progress', scheduleBufferedRangesSync);
useEventListener(video, 'seeked', handleSeeked);
useEventListener(video, 'emptied', () => playerStore.resetBuffer());
useEventListener(video, 'loadstart', handleLoadStart);
useEventListener(video, 'waiting', () => playerStore.setLoading(true));
useEventListener(video, 'stalled', () => playerStore.setLoading(true));
useEventListener(video, 'loadeddata', () => playerStore.setLoading(false));
useEventListener(video, 'canplay', () => playerStore.setLoading(false));
useEventListener(video, 'error', handleError);
useEventListener(video, 'ended', finishPlayback);
useEventListener(video, 'play', () => playerStore.play());
useEventListener(video, 'playing', () => playerStore.setLoading(false));
useEventListener(video, 'pause', () => playerStore.pause());

function getErrorMessage(error: unknown, fallback: string) {
	if (error instanceof Error && error.message) {
		return error.message;
	}
	if (typeof error === 'string' && error) {
		return error;
	}
	return fallback;
}

onMounted(() => {
	const el = video.value;
	if (!el) {
		playerStore.setLoading(false);
		rejectInitialized('播放器不存在');
		return;
	}
	applyVolume();
	transport = createMediaTransport(
		el,
		{ hls: playerStore.isSupportedHls, nativeHls: playerStore.isSupportedNative },
		{
			onError(message) {
				playerStore.setLoading(false);
				playerStore.pause();
				ElMessage.error(message);
			},
			onPreviewAvailable(available) {
				playerStore.setPreviewAvailable(available);
			},
			onSubtitleTracks(tracks) {
				const version = sourceVersion;
				playerStore.setSubtitleTracks(tracks.map(({ id, name }) => ({ id, name })));
				const defaultTrack = tracks.find((track) => track.isDefault);
				if (!defaultTrack) {
					return;
				}
				// 没有为当前季保存过选择时，沿用 HLS 清单标记的默认轨道
				void playerStore.getSeasonSubtitleTrack().then((id) => {
					if (version !== sourceVersion || !isUndefined(id)) {
						return;
					}
					playerStore.setSeasonSubtitleTrack(defaultTrack.id);
				});
			},
			onBufferChanged: scheduleBufferedRangesSync,
		},
	);
	if (!transport) {
		playerStore.setLoading(false);
		rejectInitialized('浏览器不支持 HLS');
		return;
	}
	resolveInitialized();
	registerPlayerDriver({ shot, getPreviewImage });
});

onBeforeUnmount(() => {
	if (bufferSyncFrame !== null) {
		cancelAnimationFrame(bufferSyncFrame);
		bufferSyncFrame = null;
	}
	registerPlayerDriver(null);
	playerStore.setLoading(false);
	playerStore.pause();
	transport?.destroy();
	transport = null;
	playerStore.reset(true);
});
</script>

<style scoped lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;

.video-player-container {
	width: 100%;
	height: 100%;
	position: relative;
}

.video-target {
	width: 100%;
	height: 100%;
	object-fit: contain;
	object-position: center;
}

.video-loading {
	pointer-events: none;
	position: absolute;
	top: 50%;
	left: 50%;
	transform: translate(-50%, -50%);
	color: map.get(token.$theme, 'l-9');
}
</style>
