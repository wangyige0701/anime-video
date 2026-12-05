import type { VideoPlayData } from '@/@types/video';
import type { EpisodeKind } from '~shared/episode-kind';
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
	/** 集类型跟着当前媒体走：播放器标题区据此标注「特别篇」 */
	const episodeKind = ref<EpisodeKind>('main');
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
		episodeKind.value = data.episodeKind ?? 'main';
		videoPath.value = data.videoPath;
	}

	/**
	 * 标记当前媒体为最近观看。
	 *
	 * 调用时机必须在 `applyPlayData()` 之后。季与集都属于单个 series，合并成
	 * 一次写入避免两次读改写互相覆盖；写入本身是 fire-and-forget，播放不等待
	 * 本地存储完成。
	 */
	function markPlayed() {
		if (seriesId.value && seasonId.value && episodeId.value) {
			const storage = VideoInfoStorage.create(seriesId.value, seasonId.value, episodeId.value);
			lastSeasonId.value = seasonId.value;
			lastEpisodeId.value = episodeId.value;
			void storage.setSeriesFields({
				[LAST_SEASON_ID_FIELD]: seasonId.value,
				[LAST_EPISODE_ID_FIELD]: episodeId.value,
			});
		}
		void setSeriesId(seriesId.value);
	}

	async function setSeriesId(id: string) {
		if (id) {
			seriesId.value = id;
			lastSeriesId.value = id;
			await VideoInfoStorage.set(LAST_SERIES_ID_STORAGE_KEY, id);
		}
	}

	/**
	 * 更新当前会话所在的季。
	 *
	 * 不写全局设置：最近观看的季按 series 隔离，由 `markPlayed()` 写入
	 * series_state，写成全局键会让不同系列的季互相覆盖。
	 */
	function setSeasonId(id: string) {
		if (id) {
			seasonId.value = id;
			lastSeasonId.value = id;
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
	 * `isPlayer` 为 true 表示只销毁媒体层（VideoPlayer 卸载），保留正在浏览的系列与
	 * 「最近观看」记录，关闭播放器后详情页仍要标注集位置；退出详情时才清掉这些值，
	 * 下次进入重新从存储恢复，避免跨系列串用实时记录。
	 */
	function reset(isPlayer = false) {
		if (!isPlayer) {
			seriesId.value = '';
			seriesTitle.value = '';
			lastSeasonId.value = '';
			lastEpisodeId.value = '';
		}
		seasonId.value = '';
		seasonTitle.value = '';
		episodeId.value = '';
		episodeTitle.value = '';
		episodeKind.value = 'main';
		videoPath.value = '';
	}

	return {
		seriesId,
		seasonId,
		episodeId,
		seriesTitle,
		seasonTitle,
		episodeTitle,
		episodeKind,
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
