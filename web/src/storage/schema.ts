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
	/** 收藏的系列；`position` 是用户手动调整后的顺序，容量淘汰时保留 */
	collect: 'collect_state',
	/** 浏览历史；按 `viewedAt` 倒序展示 */
	history: 'history_state',
	/** Bangumi 检索偏好：系列页与季页各存一行，容量淘汰时保留 */
	bangumiSearch: 'bangumi_search',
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
 *
 * `version` 决定 IndexedDB 的库版本：只有版本号变化才会触发 `onupgradeneeded`，
 * 新增表或索引必须同时把它 +1，否则老库里没有新对象仓库 / 索引，读写会直接抛事务错误。
 * 新增列不用升版本：对象仓库不校验列，旧行读到缺省字段按未设置处理。原生 SQLite 的
 * `CREATE TABLE IF NOT EXISTS` 不会给老表补列，由 `NativeSqliteStorageEngine` 打开时
 * 按 schema 逐表比对并用 `ALTER TABLE ADD COLUMN` 补齐。
 */
export const PLAYER_STORAGE_SCHEMA: StorageSchema = {
	version: 3,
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
		{
			// 主键就是 seriesId：同一部动画只会收藏一次，顺序由 `position` 表达。
			// 列名不用 `order`——那是 SQL 关键字，虽然建表语句带引号，读 SQL 时容易误判。
			name: STORAGE_TABLE.collect,
			persistent: true,
			columns: [
				KEY_COLUMN,
				{ name: 'seriesId', type: 'string', index: true },
				{ name: 'position', type: 'number' },
			],
		},
		{
			// 历史只保留「最近一次浏览」，同一部动画再次浏览是覆盖而不是追加，
			// 因此主键同样是 seriesId，`viewedAt` 只决定列表位置。
			name: STORAGE_TABLE.history,
			flushDelay: 500,
			columns: [
				KEY_COLUMN,
				{ name: 'seriesId', type: 'string', index: true },
				{ name: 'viewedAt', type: 'number' },
			],
		},
		{
			// 主键是 `kind:id`：系列页与季页各一行，同系列下的季不能用系列那一行，
			// 否则在季页改页数会把系列页的检索习惯一起改掉。
			// 季级没有成员关键词（检索接口不接受），该列固定空数组。
			name: STORAGE_TABLE.bangumiSearch,
			persistent: true,
			flushDelay: 100,
			columns: [
				KEY_COLUMN,
				{ name: 'kind', type: 'string' },
				{ name: 'scopeId', type: 'string', index: true },
				{ name: 'searchPages', type: 'number' },
				{ name: 'memberKeywords', type: 'json' },
				{ name: 'customKeywords', type: 'json' },
				{ name: 'matchHint', type: 'string' },
				{ name: 'alignHint', type: 'string' },
			],
		},
	],
};
