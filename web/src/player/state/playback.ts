import type { PlayerScope } from './session';
import { VideoInfoStorage } from '@/utils/videoInfoStorage';
import { ref } from 'vue';

interface PlaybackDeps {
	getScope: () => PlayerScope;
}

/**
 * 单个媒体源的播放状态。
 *
 * 当前时间、时长、缓冲、加载态随播放源切换而重置；进度落盘仍按
 * `series/season/episode` 分层，因此通过 `getScope()` 惰性读取身份，
 * 不在模块初始化时捕获一份快照。
 */
export function createPlayerPlayback(deps: PlaybackDeps) {
	const isPlaying = ref(false);
	const currentTime = ref(0);
	const duration = ref(0);
	const buffer = ref<Array<[number, number]>>([]);
	const isLoading = ref(true);
	const isPreviewAvailable = ref(false);

	function seek(time: number) {
		currentTime.value = time;
		const { seriesId, seasonId, episodeId } = deps.getScope();
		if (seriesId && seasonId && episodeId) {
			const storage = VideoInfoStorage.create(seriesId, seasonId, episodeId);
			if (duration.value > 0 && Number.isFinite(duration.value) && time >= duration.value) {
				void storage.deleteEpisode(VideoInfoStorage.CURRENT_TIME_FIELD);
			} else {
				void storage.setEpisode(VideoInfoStorage.CURRENT_TIME_FIELD, time);
			}
		}
	}

	function clearSeekStorage() {
		const { seriesId, seasonId, episodeId } = deps.getScope();
		void VideoInfoStorage.create(seriesId, seasonId, episodeId).deleteEpisode(VideoInfoStorage.CURRENT_TIME_FIELD);
	}

	function play() {
		isPlaying.value = true;
	}

	function pause() {
		isPlaying.value = false;
	}

	function togglePlay() {
		if (isPlaying.value) {
			pause();
		} else {
			play();
		}
	}

	function setDuration(value: number) {
		duration.value = value;
	}

	function setBuffer(start: number, end: number) {
		if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
			return;
		}
		buffer.value.push([start, end]);
	}

	function resetBuffer() {
		buffer.value = [];
	}

	function setLoading(loading: boolean) {
		isLoading.value = loading;
	}

	/** 当前源是否带 I-frame 预览图轨道，由清单加载结果写入 */
	function setPreviewAvailable(available: boolean) {
		isPreviewAvailable.value = available;
	}

	/** 切源或关闭播放器时重置媒体状态；不清除用户偏好 */
	function reset() {
		pause();
		currentTime.value = 0;
		duration.value = 0;
		isLoading.value = true;
		isPreviewAvailable.value = false;
		resetBuffer();
	}

	return {
		isPlaying,
		currentTime,
		duration,
		buffer,
		isLoading,
		isPreviewAvailable,
		seek,
		clearSeekStorage,
		play,
		pause,
		togglePlay,
		setDuration,
		setBuffer,
		resetBuffer,
		setLoading,
		setPreviewAvailable,
		reset,
	};
}
