/** 详情页只需要季与集的身份结构，避免工具层依赖领域实例 */
interface SeasonLike {
	id: string;
	episodes: Array<{ id: string }>;
}

/**
 * 找到指定集所在的季。
 *
 * 播放器 store 的最近观看记录是全局的，详情页只接受落在本页季列表里的集，
 * 否则从一个系列跳到另一个系列时会串用上一个系列的位置。
 * 集不存在或 ID 为空时返回空串，调用方按「没有记录」处理。
 */
export function findSeasonIdOfEpisode(seasons: readonly SeasonLike[], episodeId: string): string {
	if (!episodeId) {
		return '';
	}
	const season = seasons.find((item) => item.episodes.some((episode) => episode.id === episodeId));
	return season?.id ?? '';
}
