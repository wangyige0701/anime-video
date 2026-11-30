import type { VideoPlayData } from '@/@types/video';
import { LAST_EPISODE_ID_FIELD, LAST_SEASON_ID_FIELD, LAST_SERIES_ID_STORAGE_KEY } from '@/config/constants';
import { VideoInfoStorage } from '@/utils/videoInfoStorage';
import { ref } from 'vue';

/** 当前播放作用域，供播放进度、字幕等按 series/season/episode 分层读写 */
export interface PlayerScope {
	seriesId: string;
	seasonId: string;
	episodeId: string;
}

/**
 * 一次播放会话的身份与最近访问记录。
 *
 * 标题、ID、路径是当前媒体的身份，关闭播放器后即可清空；
 * `lastSeasonId` / `lastEpisodeId` 是详情页恢复位置用的持久记录，写在同一 series 下。
 */
export function createPlayerSession() {
	const seriesId = ref('');
	const seasonId = ref('');
	const episodeId = ref('');
	const seriesTitle = ref('');
	const seasonTitle = ref('');
	const episodeTitle = ref('');
	const videoPath = ref('');
	const lastSeriesId = ref('');
	const lastSeasonId = ref('');
	const lastEpisodeId = ref('');

	async function initialize() {
		lastSeriesId.value = await VideoInfoStorage.get<string>(LAST_SERIES_ID_STORAGE_KEY, '');
	}

	function getScope(): PlayerScope {
		return {
			seriesId: seriesId.value,
			seasonId: seasonId.value,
			episodeId: episodeId.value,
		};
	}

	/** 只写入当前媒体身份，不触发最近观看落盘；用于先读取该集的字幕轨道 */
	function applyPlayData(data: VideoPlayData) {
		seriesId.value = data.seriesId;
		seasonId.value = data.seasonId;
		episodeId.value = data.episodeId;
		seriesTitle.value = data.seriesTitle;
		seasonTitle.value = data.seasonTitle;
		episodeTitle.value = data.episodeTitle;
		videoPath.value = data.videoPath;
	}

	/**
	 * 标记当前媒体为最近观看。
	 *
	 * 调用时机必须在 `applyPlayData()` 之后：`setSeasonId()` 与最近剧集记录
	 * 都依赖已写入的 series/season/episode。写入本身是 fire-and-forget，
	 * 播放不等待本地存储完成。
	 */
	function markPlayed() {
		if (seriesId.value && seasonId.value && episodeId.value) {
			const storage = VideoInfoStorage.create(seriesId.value, seasonId.value, episodeId.value);
			void setSeasonId(seasonId.value);
			lastEpisodeId.value = episodeId.value;
			void storage.setSeries(LAST_EPISODE_ID_FIELD, episodeId.value);
		}
		void setSeriesId(seriesId.value);
	}

	async function setSeriesId(id: string) {
		if (id) {
			seriesId.value = id;
			lastSeriesId.value = id;
			await VideoInfoStorage.set(LAST_SERIES_ID_STORAGE_KEY, id, true);
		}
	}

	async function setSeasonId(id: string) {
		if (id) {
			seasonId.value = id;
			lastSeasonId.value = id;
			await VideoInfoStorage.set(LAST_SEASON_ID_FIELD, id, true);
		}
	}

	async function getLastSeasonId() {
		const { seriesId, seasonId, episodeId } = getScope();
		return await VideoInfoStorage.create(seriesId, seasonId, episodeId).getSeries<string>(LAST_SEASON_ID_FIELD);
	}

	async function getLastEpisodeId() {
		const { seriesId, seasonId, episodeId } = getScope();
		return await VideoInfoStorage.create(seriesId, seasonId, episodeId).getSeries<string>(LAST_EPISODE_ID_FIELD);
	}

	/**
	 * 清空当前播放身份。
	 *
	 * `isPlayer` 为 true 表示只销毁媒体层（VideoPlayer 卸载），保留正在浏览的系列，
	 * 供详情页刷新按钮等仍按系列工作的入口使用；退出详情时才清掉系列本身。
	 */
	function reset(isPlayer = false) {
		if (!isPlayer) {
			seriesId.value = '';
			seriesTitle.value = '';
		}
		seasonId.value = '';
		seasonTitle.value = '';
		episodeId.value = '';
		episodeTitle.value = '';
		videoPath.value = '';
		lastSeasonId.value = '';
		lastEpisodeId.value = '';
	}

	return {
		seriesId,
		seasonId,
		episodeId,
		seriesTitle,
		seasonTitle,
		episodeTitle,
		videoPath,
		lastSeriesId,
		lastSeasonId,
		lastEpisodeId,
		initialize,
		getScope,
		applyPlayData,
		markPlayed,
		setSeriesId,
		setSeasonId,
		getLastSeasonId,
		getLastEpisodeId,
		reset,
	};
}
