import type { StorageSchema } from './types';

export const STORAGE_TABLE = {
	/** 用户设置与首页筛选；容量淘汰时保留 */
	settings: 'settings',
	/** series 层的最近观看记录 */
	series: 'series_state',
	/** season 层的字幕选中项 */
	season: 'season_state',
	/** episode 层的播放进度 */
	episode: 'episode_state',
} as const;

const KEY_COLUMN = { name: 'key', type: 'string', primary: true } as const;

/**
 * 播放器与本地偏好的表结构。
 *
 * 设计成显式表而不是一个大 JSON：
 * - IndexedDB 可以直接用对象仓库与索引；
 * - 未来 Electron / 安卓原生 SQLite 可以复用同一份 DDL；
 * - localStorage 兜底时按表序列化，容量淘汰可以按行粒度进行。
 *
 * 频率低的设置写入延迟 100ms；播放进度写入 500ms，避免 timeupdate 期间频繁落盘。
 */
export const PLAYER_STORAGE_SCHEMA: StorageSchema = {
	version: 1,
	tables: [
		{
			name: STORAGE_TABLE.settings,
			persistent: true,
			flushDelay: 100,
			columns: [KEY_COLUMN, { name: 'value', type: 'json' }],
		},
		{
			name: STORAGE_TABLE.series,
			flushDelay: 200,
			columns: [
				KEY_COLUMN,
				{ name: 'seriesId', type: 'string', index: true },
				{ name: 'lastSeasonId', type: 'string', optional: true },
				{ name: 'lastEpisodeId', type: 'string', optional: true },
			],
		},
		{
			name: STORAGE_TABLE.season,
			flushDelay: 200,
			columns: [
				KEY_COLUMN,
				{ name: 'seriesId', type: 'string', index: true },
				{ name: 'seasonId', type: 'string' },
				{ name: 'subtitleTrack', type: 'number', optional: true },
			],
		},
		{
			name: STORAGE_TABLE.episode,
			flushDelay: 500,
			columns: [
				KEY_COLUMN,
				{ name: 'seriesId', type: 'string', index: true },
				{ name: 'seasonId', type: 'string', index: true },
				{ name: 'episodeId', type: 'string' },
				{ name: 'currentTime', type: 'number', optional: true },
			],
		},
	],
};
