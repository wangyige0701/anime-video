import {
	AUTO_PLAY_STORAGE_KEY,
	INDEX_FILTER_STORAGE_KEY,
	LAST_EPISODE_ID_FIELD,
	LAST_SEASON_ID_FIELD,
	LAST_SERIES_ID_STORAGE_KEY,
	SUBTITLE_TRACK_STORAGE_KEY,
	VIDEO_INFO_STORAGE_KEY,
	VOLUME_STORAGE_KEY,
} from '@/config/constants';

/** 清理完成标记，避免每次启动重复扫描旧键 */
const RESET_MARKER = 'anime-video:storage:reset';

/**
 * 旧版浏览器存储的键。
 *
 * 这些键属于「嵌套树 + `{ v, t, __persist }` 信封」的旧方案，当前数据全部
 * 落在 settings / series_state / season_state / episode_state 四张表里。
 * 旧数据没有保留价值，直接丢弃即可，不做迁移也不读取。
 */
const OBSOLETE_KEYS = [
	VIDEO_INFO_STORAGE_KEY,
	VOLUME_STORAGE_KEY,
	AUTO_PLAY_STORAGE_KEY,
	SUBTITLE_TRACK_STORAGE_KEY,
	LAST_SERIES_ID_STORAGE_KEY,
	LAST_SEASON_ID_FIELD,
	LAST_EPISODE_ID_FIELD,
	INDEX_FILTER_STORAGE_KEY,
];

/**
 * 丢弃旧版浏览器存储。
 *
 * 仅在应用首次打开数据库时执行一次：删除旧键并写下标记。主题键
 * （`themeStorage` 的同步 localStorage）不属于旧数据，不能被清除。
 */
export function resetObsoleteStorage() {
	const storage = getLocalStorage();
	if (!storage) {
		return;
	}
	try {
		if (storage.getItem(RESET_MARKER) === '1') {
			return;
		}
	} catch {
		return;
	}
	for (const key of OBSOLETE_KEYS) {
		try {
			storage.removeItem(key);
		} catch {
			// 单个键删除失败不影响其它键
		}
	}
	try {
		storage.setItem(RESET_MARKER, '1');
	} catch {
		// 无法写标记时下次启动会再清一次，结果一致
	}
}

function getLocalStorage(): Storage | null {
	try {
		return typeof localStorage === 'undefined' ? null : localStorage;
	} catch {
		return null;
	}
}
