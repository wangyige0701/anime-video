import type { VideoPlayData } from '@/@types/video';
import { isNumber, isUndefined } from '@wang-yige/utils';
import { defineStore } from 'pinia';
import { VideoInfoStorage } from '@/utils/videoInfoStorage';
import { readPlayerCapabilities } from '@/player/state/capabilities';
import { createPlayerPlayback } from '@/player/state/playback';
import { createPlayerPreferences } from '@/player/state/preferences';
import { createPlayerSession } from '@/player/state/session';
import { createPlayerSubtitles } from '@/player/state/subtitles';
import { createPlayerUi } from '@/player/state/ui';

/**
 * 播放器状态门面。
 *
 * 状态按生命周期拆在 `@/player/state/*`：偏好与应用级设置持久化、会话跟随播放器实例、
 * 播放状态跟随单个媒体源。这里只负责组装与 `setVideo()` / `reset()` 的时序；
 * 跨模块动作（换集、截图、全屏）在 `@/player/commands`，不要塞回本文件。
 */
export const usePlayerStore = defineStore('player', () => {
	const capabilities = readPlayerCapabilities();
	const preferences = createPlayerPreferences();
	const session = createPlayerSession();
	const playback = createPlayerPlayback({ getScope: session.getScope });
	const subtitles = createPlayerSubtitles({ getScope: session.getScope });
	const ui = createPlayerUi();
	let videoRequestVersion = 0;

	async function initialize() {
		await Promise.all([preferences.initialize(), session.initialize()]);
	}

	/**
	 * 切换播放资源。
	 *
	 * 顺序不能变：先写媒体身份，才能按该集读取字幕轨道与最近观看记录；
	 * 再重置播放状态，最后恢复进度。异步恢复必须核对版本号，避免较早一次
	 * 切换覆盖新结果。
	 */
	async function setVideo(data: VideoPlayData) {
		const requestVersion = ++videoRequestVersion;
		session.applyPlayData(data);
		subtitles.setTrackId((await subtitles.getSeasonSubtitleTrack()) ?? -1);
		session.markPlayed();
		playback.pause();
		playback.setDuration(0);
		if (isNumber(data.currentTime) && data.currentTime >= 0) {
			playback.seek(data.currentTime);
			return;
		}
		const { seriesId, seasonId, episodeId } = session.getScope();
		const storage = VideoInfoStorage.create(seriesId, seasonId, episodeId);
		const record = await storage.getEpisode<number>(VideoInfoStorage.CURRENT_TIME_FIELD);
		if (requestVersion !== videoRequestVersion) {
			return;
		}
		if (isValidPlaybackTime(record)) {
			playback.currentTime.value = record;
		} else {
			playback.currentTime.value = 0;
			if (!isUndefined(record)) {
				void storage.deleteEpisode(VideoInfoStorage.CURRENT_TIME_FIELD);
			}
		}
	}

	/** 关闭播放器/退出详情：清空当前媒体与 UI 状态，保留偏好与能力 */
	function reset(isPlayer = false) {
		playback.pause();
		session.reset(isPlayer);
		playback.reset();
		ui.reset();
		subtitles.reset();
	}

	return {
		// ---- 生命周期 ----
		initialize,
		setVideo,
		reset,

		// ---- 播放偏好（应用级，持久化） ----
		volume: preferences.volume,
		setVolume: preferences.setVolume,
		playbackRate: preferences.playbackRate,
		togglePlaybackRate: preferences.togglePlaybackRate,
		isAutoPlay: preferences.isAutoPlay,
		setIsAutoPlay: preferences.setIsAutoPlay,
		isSubtitleTrack: preferences.isSubtitleTrack,
		setIsSubtitleTrack: preferences.setIsSubtitleTrack,

		// ---- 媒体身份（一次播放会话） ----
		seriesId: session.seriesId,
		seriesTitle: session.seriesTitle,
		seasonId: session.seasonId,
		seasonTitle: session.seasonTitle,
		episodeId: session.episodeId,
		episodeTitle: session.episodeTitle,
		episodeKind: session.episodeKind,
		videoPath: session.videoPath,
		setSeriesId: session.setSeriesId,
		setSeasonId: session.setSeasonId,

		// ---- 最近观看（跨会话保留） ----
		lastEpisodeId: session.lastEpisodeId,
		getLastSeasonId: session.getLastSeasonId,
		getLastEpisodeId: session.getLastEpisodeId,

		// ---- 播放状态（单个媒体源） ----
		isPlaying: playback.isPlaying,
		play: playback.play,
		pause: playback.pause,
		togglePlay: playback.togglePlay,
		currentTime: playback.currentTime,
		seek: playback.seek,
		clearSeekStorage: playback.clearSeekStorage,
		duration: playback.duration,
		setDuration: playback.setDuration,
		buffer: playback.buffer,
		setBuffer: playback.setBuffer,
		resetBuffer: playback.resetBuffer,
		isLoading: playback.isLoading,
		setLoading: playback.setLoading,

		// ---- 字幕 ----
		subtitleTracks: subtitles.tracks,
		setSubtitleTracks: subtitles.setTracks,
		subtitleTrackId: subtitles.trackId,
		setSeasonSubtitleTrack: subtitles.setSeasonSubtitleTrack,
		getSeasonSubtitleTrack: subtitles.getSeasonSubtitleTrack,
		isSubtitleTrackUseable: subtitles.isUseable,
		resetSubtitleTrackUseable: subtitles.resetUseable,

		// ---- 控制器 UI（一次播放器实例） ----
		isControllerActive: ui.isControllerActive,
		triggerControllerActive: ui.triggerControllerActive,
		triggerControllerInactive: ui.triggerControllerInactive,
		clearControllerActiveTimeout: ui.clearControllerActiveTimeout,
		isVolumeDragging: ui.isVolumeDragging,
		setIsVolumeDragging: ui.setIsVolumeDragging,
		isFullScreen: ui.isFullScreen,
		setIsFullScreen: ui.setIsFullScreen,
		seekPreviewTime: ui.seekPreviewTime,
		setSeekPreviewTime: ui.setSeekPreviewTime,

		// ---- 媒体能力（进程级 / 当前源） ----
		isSupportedHls: capabilities.hls,
		isSupportedNative: capabilities.nativeHls,
		isPreviewAvailable: playback.isPreviewAvailable,
		setPreviewAvailable: playback.setPreviewAvailable,
	};
});

function isValidPlaybackTime(value: unknown): value is number {
	return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}
