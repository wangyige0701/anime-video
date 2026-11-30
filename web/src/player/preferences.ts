import {
	AUTO_PLAY_STORAGE_KEY,
	DEFAULT_AUTO_PLAY,
	DEFAULT_SUBTITLE_TRACK,
	DEFAULT_VOLUME,
	PLAYBACK_RATES,
	SUBTITLE_TRACK_STORAGE_KEY,
	VOLUME_STORAGE_KEY,
} from '@/config/constants';
import { VideoInfoStorage } from '@/utils/videoInfoStorage';
import { ref } from 'vue';

type PlaybackRate = (typeof PLAYBACK_RATES)[number];

/**
 * 应用级播放偏好。
 *
 * 这份状态跨路由共享（详情页、设置页都读同一份），并且持久化在本机，
 * 因此放在 Pinia store 的应用级切片里；播放会话销毁时不应重置。
 */
export function createPlayerPreferences() {
	const volume = ref(DEFAULT_VOLUME);
	const playbackRate = ref<PlaybackRate>(PLAYBACK_RATES[0]);
	const isAutoPlay = ref(DEFAULT_AUTO_PLAY);
	const isSubtitleTrack = ref(DEFAULT_SUBTITLE_TRACK);

	async function initialize() {
		volume.value = normalizeVolumePercent(await VideoInfoStorage.get<number>(VOLUME_STORAGE_KEY, DEFAULT_VOLUME));
		isAutoPlay.value = await VideoInfoStorage.get<boolean>(AUTO_PLAY_STORAGE_KEY, DEFAULT_AUTO_PLAY);
		isSubtitleTrack.value = await VideoInfoStorage.get<boolean>(SUBTITLE_TRACK_STORAGE_KEY, DEFAULT_SUBTITLE_TRACK);
	}

	function setVolume(value: number) {
		const volumePercent = normalizeVolumePercent(value);
		volume.value = volumePercent;
		void VideoInfoStorage.set(VOLUME_STORAGE_KEY, volumePercent, true);
	}

	function togglePlaybackRate() {
		const currentIndex = PLAYBACK_RATES.indexOf(playbackRate.value);
		playbackRate.value = PLAYBACK_RATES[(currentIndex + 1) % PLAYBACK_RATES.length] ?? PLAYBACK_RATES[0];
	}

	function setIsAutoPlay(autoPlay: boolean) {
		isAutoPlay.value = autoPlay;
		void VideoInfoStorage.set(AUTO_PLAY_STORAGE_KEY, autoPlay, true);
	}

	function setIsSubtitleTrack(enabled: boolean) {
		isSubtitleTrack.value = enabled;
		void VideoInfoStorage.set(SUBTITLE_TRACK_STORAGE_KEY, enabled, true);
	}

	return {
		volume,
		playbackRate,
		isAutoPlay,
		isSubtitleTrack,
		initialize,
		setVolume,
		togglePlaybackRate,
		setIsAutoPlay,
		setIsSubtitleTrack,
	};
}

function normalizeVolumePercent(volume: number) {
	return Number.isFinite(volume) ? Math.min(Math.max(volume, 0), 100) : DEFAULT_VOLUME;
}
