import type { LibraryIdMap } from '~types/videos';
import { STORAGE_TABLE } from '@/storage/schema';
import type { StorageDatabase } from '@/storage/database';
import type { StorageRow } from '@/storage/types';
import { getIdMap } from '@/api/library';

/** `settings` 表里记录"这份映射已经应用过"的键 */
export const ID_MAP_APPLIED_KEY = 'idMapAppliedAt';

export interface IdMapApplyResult {
	/** 是否真正执行了重映射（映射已应用过时为 false） */
	applied: boolean;
	/** 被改写的行数（含主键变化与业务列变化） */
	migrated: number;
}

/**
 * 把库迁移产出的 id 映射应用到本地数据。
 *
 * 服务端 id 变了，浏览器里以 id 为主键的数据会失联。**主键 `key` 与业务列必须一起改**：
 * 只改列会让主键留着旧 id，下次写入反而生成重复行。
 *
 * 表与列的对应关系固定（`web/src/storage/schema.ts`）：
 *
 * | 表 | 主键 | 需要重映射的列 |
 * | --- | --- | --- |
 * | `series_state` | 系列 id | `seriesId`、`lastSeasonId`、`lastEpisodeId` |
 * | `season_state` | 季 id | `seriesId`、`seasonId` |
 * | `episode_state` | 集 id | `seriesId`、`seasonId`、`episodeId` |
 * | `collect_state` | 系列 id | `seriesId`（`position` 保留） |
 * | `history_state` | 系列 id | `seriesId`（`viewedAt` 保留） |
 *
 * 幂等：`settings` 表记录 `idMapAppliedAt`，映射的 `generatedAt` 不比它新时直接跳过。
 * 失败不阻断使用——只影响旧历史能否点开，用户仍可正常浏览。
 */
export async function applyIdMap(database: StorageDatabase, map: LibraryIdMap): Promise<IdMapApplyResult> {
	const settings = database.table<StorageRow>(STORAGE_TABLE.settings);
	const marker = await settings.get(ID_MAP_APPLIED_KEY);
	const appliedAt = typeof marker?.value === 'string' ? marker.value : '';
	if (appliedAt && appliedAt >= map.generatedAt) {
		return { applied: false, migrated: 0 };
	}

	let migrated = 0;
	migrated += await migrateTable(database, STORAGE_TABLE.series, map.series, {
		seriesId: map.series,
		lastSeasonId: map.seasons,
		lastEpisodeId: map.episodes,
	});
	migrated += await migrateTable(database, STORAGE_TABLE.season, map.seasons, {
		seriesId: map.series,
		seasonId: map.seasons,
	});
	migrated += await migrateTable(database, STORAGE_TABLE.episode, map.episodes, {
		seriesId: map.series,
		seasonId: map.seasons,
		episodeId: map.episodes,
	});
	migrated += await migrateTable(database, STORAGE_TABLE.collect, map.series, { seriesId: map.series });
	migrated += await migrateTable(database, STORAGE_TABLE.history, map.series, { seriesId: map.series });

	await settings.set({ key: ID_MAP_APPLIED_KEY, value: map.generatedAt });
	return { applied: true, migrated };
}

/**
 * 启动时应用一次待处理的 id 映射。
 *
 * 没有映射（尚未迁移）或请求失败时静默返回：这只是"旧记录能不能点开"的增强，
 * 不该让首屏失败或弹错。
 */
export async function applyPendingIdMap(database: StorageDatabase) {
	try {
		const map = await getIdMap().catch(() => null);
		if (!map) {
			return { applied: false, migrated: 0 } satisfies IdMapApplyResult;
		}
		return await applyIdMap(database, map);
	} catch {
		return { applied: false, migrated: 0 } satisfies IdMapApplyResult;
	}
}

async function migrateTable(
	database: StorageDatabase,
	tableName: string,
	keyMap: Record<string, string>,
	columns: Record<string, Record<string, string>>,
) {
	const table = database.table<StorageRow>(tableName);
	const rows = await table.list();
	const toDelete: string[] = [];
	const toSet: StorageRow[] = [];
	for (const row of rows) {
		const next: StorageRow = { ...row };
		let changed = false;

		const nextKey = keyMap[row.key];
		if (nextKey && nextKey !== row.key) {
			next.key = nextKey;
			changed = true;
		}

		for (const [column, columnMap] of Object.entries(columns)) {
			const value = row[column];
			if (typeof value === 'string' && columnMap[value] && columnMap[value] !== value) {
				next[column] = columnMap[value];
				changed = true;
			}
		}

		if (!changed) {
			continue;
		}
		if (next.key !== row.key) {
			toDelete.push(row.key);
		}
		toSet.push(next);
	}

	if (!toSet.length) {
		return 0;
	}
	// 先删旧主键再写新行：A→B、B→C 同时存在时，先写后删会把刚写入的新行删掉。
	if (toDelete.length) {
		await table.deleteMany(toDelete);
	}
	await table.setMany(toSet);
	return toSet.length;
}
