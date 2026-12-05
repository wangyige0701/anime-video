import type { EpisodeKind } from '~shared/episode-kind';

export interface VideoPlayData {
	seriesTitle: string;
	seriesId: string;
	seasonTitle: string;
	seasonId: string;
	episodeTitle: string;
	episodeId: string;
	videoPath: string;
	currentTime?: number;
	/** 集类型：仅用于播放器标题区标注「特别篇」，缺省按正片处理 */
	episodeKind?: EpisodeKind;
}

export interface VideoInfoEpisode extends Record<string, unknown> {
	episodeId: string;
	t: number;
	currentTime?: number;
}

export interface VideoInfoSeason extends Record<string, unknown> {
	seasonId: string;
	t: number;
	episodes: VideoInfoEpisode[];
}

export interface VideoInfoSeries extends Record<string, unknown> {
	seriesId: string;
	t: number;
	seasons: VideoInfoSeason[];
}

export type VideoInfoStore = VideoInfoSeries[];
