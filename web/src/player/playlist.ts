import type { VideoPlayData } from '@/@types/video';
import type { EpisodeKind } from '~shared/episode-kind';

/** 播放列表条目只保留播放需要的身份与标题，不依赖 Series/Season/Episode 领域实例 */
export interface PlaylistEntry extends VideoPlayData {
	seriesId: string;
	seriesTitle: string;
	seasonId: string;
	seasonTitle: string;
	episodeId: string;
	episodeTitle: string;
	videoPath: string;
	/** 集类型随条目带进播放器，标题区的「特别篇」标记靠它 */
	episodeKind: EpisodeKind;
}

export interface PlaylistSeason {
	id: string;
	title: string;
	episodes: ReadonlyArray<{ id: string; title: string; path: string; kind: EpisodeKind }>;
}

export interface PlaylistSeasonGroup {
	id: string;
	title: string;
	episodes: PlaylistEntry[];
}

/**
 * 把详情页拼接后的季列表摊平成播放顺序。
 *
 * 顺序即「季顺序 + 季内集顺序」，与详情页展示一致；合并系列的成员季已经
 * 在调用方拼接好，这里不做任何去重或重排。
 */
export function createPlaylist(
	series: { id: string; title: string },
	seasons: readonly PlaylistSeason[],
): PlaylistEntry[] {
	return seasons.flatMap((season) =>
		season.episodes.map((episode) => ({
			seriesId: series.id,
			seriesTitle: series.title,
			seasonId: season.id,
			seasonTitle: season.title,
			episodeId: episode.id,
			episodeTitle: episode.title,
			videoPath: episode.path,
			episodeKind: episode.kind,
		})),
	);
}

/** 按季分组，供播放器内的选集列表渲染；保持进入时的顺序 */
export function groupPlaylist(entries: readonly PlaylistEntry[]): PlaylistSeasonGroup[] {
	const groups: PlaylistSeasonGroup[] = [];
	const index = new Map<string, PlaylistSeasonGroup>();
	for (const entry of entries) {
		let group = index.get(entry.seasonId);
		if (!group) {
			group = { id: entry.seasonId, title: entry.seasonTitle, episodes: [] };
			index.set(entry.seasonId, group);
			groups.push(group);
		}
		group.episodes.push(entry);
	}
	return groups;
}

/** 当前集在播放列表中的下标；不在列表内（或参数为空）时返回 -1 */
export function findPlaylistIndex(entries: readonly PlaylistEntry[], seasonId: string, episodeId: string): number {
	if (!seasonId || !episodeId) {
		return -1;
	}
	return entries.findIndex((entry) => entry.seasonId === seasonId && entry.episodeId === episodeId);
}

/** 取相对当前位置偏移 offset 的条目；越界返回 undefined */
export function getRelativeEntry(
	entries: readonly PlaylistEntry[],
	index: number,
	offset: number,
): PlaylistEntry | undefined {
	if (index < 0) {
		return;
	}
	return entries[index + offset];
}

/** 相对当前位置是否存在可播放的上一集/下一集 */
export function canMoveBy(entries: readonly PlaylistEntry[], index: number, offset: number): boolean {
	if (index < 0) {
		return false;
	}
	const target = index + offset;
	return target >= 0 && target < entries.length;
}
