import type { PlayerScope } from './session';
import { SUBTITLE_TRACK_STORAGE_KEY } from '@/config/constants';
import { VideoInfoStorage } from '@/utils/videoInfoStorage';
import { ref } from 'vue';

export interface SubtitleTrack {
	id: number;
	name: string;
}

interface SubtitleDeps {
	getScope: () => PlayerScope;
}

/**
 * 当前播放源的字幕轨道。
 *
 * 轨道列表由 hls.js / 原生 video 在元数据就绪后写入，选中项按 season 持久化；
 * 可用状态只描述「当前源是否已经有轨道」，与用户偏好 `isSubtitleTrack` 分开。
 */
export function createPlayerSubtitles(deps: SubtitleDeps) {
	const tracks = ref<SubtitleTrack[]>([]);
	const isUseable = ref(false);
	const trackId = ref(-1);

	function setTrackId(id: number) {
		trackId.value = id;
	}

	function setTracks(list: SubtitleTrack[]) {
		tracks.value = list;
		isUseable.value = true;
	}

	function resetUseable() {
		isUseable.value = false;
	}

	function setSeasonSubtitleTrack(track: number) {
		const { seriesId, seasonId, episodeId } = deps.getScope();
		if (!seriesId || !seasonId) {
			return;
		}
		trackId.value = track;
		void VideoInfoStorage.create(seriesId, seasonId, episodeId).setSeason(SUBTITLE_TRACK_STORAGE_KEY, track);
	}

	async function getSeasonSubtitleTrack() {
		const { seriesId, seasonId, episodeId } = deps.getScope();
		if (!seriesId || !seasonId) {
			return;
		}
		return await VideoInfoStorage.create(seriesId, seasonId, episodeId).getSeason<number>(
			SUBTITLE_TRACK_STORAGE_KEY,
		);
	}

	/** 关闭播放器时清空轨道列表与可用状态，但保留用户偏好和上次选中的轨道 ID */
	function reset() {
		tracks.value = [];
		isUseable.value = false;
	}

	return {
		tracks,
		isUseable,
		trackId,
		setTrackId,
		setTracks,
		resetUseable,
		setSeasonSubtitleTrack,
		getSeasonSubtitleTrack,
		reset,
	};
}
