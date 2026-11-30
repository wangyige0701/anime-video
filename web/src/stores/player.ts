import type { VideoPlayData } from '@/@types/video';
import { isNumber, isUndefined } from '@wang-yige/utils';
import { defineStore } from 'pinia';
import { ref } from 'vue';
import { VideoInfoStorage } from '@/utils/videoInfoStorage';
import { readPlayerCapabilities } from '@/player/capabilities';
import { createPlayerPlayback } from '@/player/playback';
import { createPlayerPreferences } from '@/player/preferences';
import { createPlayerSession } from '@/player/session';
import { createPlayerSubtitles } from '@/player/subtitles';
import { createPlayerUi } from '@/player/ui';

/**
 * 播放器状态门面。
 *
 * 状态按生命周期拆在 `@/player/*`：
 * - 偏好（音量/连播/字幕开关）应用级，跨路由共享并持久化；
 * - 会话（媒体身份、最近观看）跟随一次播放器实例；
 * - 播放（时间/时长/缓冲/加载）跟随单个媒体源；
 * - 字幕与 UI 状态各自独立。
 *
 * 本文件只负责组装与 `setVideo()` / `reset()` 的时序，对外保持原有 API，
 * 让详情页、设置页和播放器组件可以逐步迁移，不需要一次性改完。
 */
export const usePlayerStore = defineStore('player', () => {
	const capabilities = readPlayerCapabilities();
	const preferences = createPlayerPreferences();
	const session = createPlayerSession();
	const playback = createPlayerPlayback({ getScope: session.getScope });
	const subtitles = createPlayerSubtitles({ getScope: session.getScope });
	const ui = createPlayerUi();
	const canPlayNextEpisode = ref(false);
	let videoRequestVersion = 0;

	async function initialize() {
		await Promise.all([preferences.initialize(), session.initialize()]);
	}

	/**
	 * 切换播放资源。
	 *
	 * 顺序不能随意调整：先写媒体身份，才能按该集读取字幕轨道与最近观看记录；
	 * 再重置播放状态。异步恢复进度后必须核对版本号，避免较早一次切换覆盖新结果。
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

	function setCanPlayNextEpisode(canPlay: boolean) {
		canPlayNextEpisode.value = canPlay;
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
		initialize,
		isPlaying: playback.isPlaying,
		seriesTitle: session.seriesTitle,
		seriesId: session.seriesId,
		seasonTitle: session.seasonTitle,
		seasonId: session.seasonId,
		episodeTitle: session.episodeTitle,
		episodeId: session.episodeId,
		videoPath: session.videoPath,
		currentTime: playback.currentTime,
		/** 是否支持 HLS */
		isSupportedHls: capabilities.hls,
		/** Safari / WebView 原生支持 HLS */
		isSupportedNative: capabilities.nativeHls,
		volume: preferences.volume,
		playbackRate: preferences.playbackRate,
		duration: playback.duration,
		buffer: playback.buffer,
		isLoading: playback.isLoading,
		/** 是否激活控制器 */
		isControllerActive: ui.isControllerActive,
		/** 是否正在拖动音量滑块 */
		isVolumeDragging: ui.isVolumeDragging,
		/** 是否全屏 */
		isFullScreen: ui.isFullScreen,
		/** 是否自动播放 */
		isAutoPlay: preferences.isAutoPlay,
		/** 是否开启字幕轨道 */
		isSubtitleTrack: preferences.isSubtitleTrack,
		/** 是否字幕轨道可用 */
		isSubtitleTrackUseable: subtitles.isUseable,
		/** 字幕轨道列表 */
		subtitleTracks: subtitles.tracks,
		/** 当前字幕轨道 */
		subtitleTrackId: subtitles.trackId,
		/** 是否可以播放下一集 */
		canPlayNextEpisode,
		/** 最近观看的集，随 `setVideo()` 实时更新，供详情页标注使用 */
		lastEpisodeId: session.lastEpisodeId,
		/** 设置视频信息 */
		setVideo,
		/** 设置当前 series 的 ID */
		setSeriesId: session.setSeriesId,
		/** 设置当前 season 的 ID */
		setSeasonId: session.setSeasonId,
		/** 获取上一个 season 的 ID */
		getLastSeasonId: session.getLastSeasonId,
		/** 获取上一个 episode 的 ID */
		getLastEpisodeId: session.getLastEpisodeId,
		/** 播放视频 */
		play: playback.play,
		/** 暂停视频 */
		pause: playback.pause,
		/** 切换播放状态 */
		togglePlay: playback.togglePlay,
		/** 设置当前播放时间 */
		seek: playback.seek,
		/** 清除当前播放时间存储 */
		clearSeekStorage: playback.clearSeekStorage,
		/** 重置播放信息 */
		reset,
		/** 设置音量 */
		setVolume: preferences.setVolume,
		/** 切换播放速率 */
		togglePlaybackRate: preferences.togglePlaybackRate,
		/** 设置视频时长 */
		setDuration: playback.setDuration,
		/** 设置缓冲区时间 */
		setBuffer: playback.setBuffer,
		/** 重置缓冲区时间 */
		resetBuffer: playback.resetBuffer,
		/** 设置加载状态 */
		setLoading: playback.setLoading,
		/** 触发控制器激活 */
		triggerControllerActive: ui.triggerControllerActive,
		/** 触发控制器不激活 */
		triggerControllerInactive: ui.triggerControllerInactive,
		/** 清除控制器激活定时器 */
		clearControllerActiveTimeout: ui.clearControllerActiveTimeout,
		/** 设置是否正在拖动音量滑块 */
		setIsVolumeDragging: ui.setIsVolumeDragging,
		/** 设置是否全屏 */
		setIsFullScreen: ui.setIsFullScreen,
		/** 设置是否自动播放 */
		setIsAutoPlay: preferences.setIsAutoPlay,
		/** 设置是否开启字幕轨道 */
		setIsSubtitleTrack: preferences.setIsSubtitleTrack,
		/** 设置当前 season 的字幕源 */
		setSeasonSubtitleTrack: subtitles.setSeasonSubtitleTrack,
		/** 读取当前 season 的字幕源 */
		getSeasonSubtitleTrack: subtitles.getSeasonSubtitleTrack,
		/** 设置字幕轨道列表 */
		setSubtitleTracks: subtitles.setTracks,
		/** 重置字幕轨道可用状态 */
		resetSubtitleTrackUseable: subtitles.resetUseable,
		/** 设置是否可以播放下一集 */
		setCanPlayNextEpisode,
	};
});

function isValidPlaybackTime(value: unknown): value is number {
	return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}
