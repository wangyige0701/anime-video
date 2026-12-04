import { getStorageDatabase, STORAGE_TABLE, type StorageRow } from '@/storage';
import { sortCollectIds, toHistoryEntries, type HistoryEntry } from './library';

interface CollectRow extends StorageRow {
	seriesId: string;
	position: number;
}

interface HistoryRow extends StorageRow {
	seriesId: string;
	viewedAt: number;
}

/**
 * 收藏与浏览历史的表读写。
 *
 * 与 `VideoInfoStorage` 同一层：只做「领域数据 ↔ 表行」的映射，不持有状态，
 * 也不决定顺序语义（那是 `utils/library.ts` 的事）。写入失败只返回 false，
 * 由 store 决定是提示还是留在内存态——本地存储不可用时页面仍然要能打开。
 */
export class LibraryStorage {
	/** 有序的收藏 id 列表 */
	public static async readCollectIds(): Promise<string[]> {
		const table = await collectTable();
		return sortCollectIds(await table.list());
	}

	/**
	 * 整表重写收藏顺序。
	 *
	 * 收藏是「一份有序列表」，增删改序都会影响其它项的位置，逐行位移会产生
	 * 大量写操作和中间态；这里直接按新顺序把 `position` 写成下标，并清掉
	 * 已经不在列表里的行（取消收藏、以及旧版本残留）。
	 */
	public static async writeCollect(ids: readonly string[]): Promise<boolean> {
		const table = await collectTable();
		const existing = await table.list();
		const kept = new Set(ids);
		const stale = existing.filter((row) => !kept.has(row.seriesId)).map((row) => row.key);
		const written = await table.setMany(ids.map((seriesId, position) => ({ key: seriesId, seriesId, position })));
		if (stale.length > 0) {
			await table.deleteMany(stale);
		}
		return written;
	}

	/** 全部浏览记录，最近在前 */
	public static async readHistory(): Promise<HistoryEntry[]> {
		const table = await historyTable();
		return toHistoryEntries(await table.list());
	}

	/** 记一次浏览：同一系列覆盖旧行，不追加 */
	public static async recordHistory(seriesId: string, viewedAt: number): Promise<boolean> {
		const table = await historyTable();
		return await table.set({ key: seriesId, seriesId, viewedAt });
	}

	public static async deleteHistory(seriesIds: readonly string[]): Promise<boolean> {
		if (seriesIds.length === 0) {
			return true;
		}
		const table = await historyTable();
		return await table.deleteMany(seriesIds);
	}

	public static async clearHistory(): Promise<boolean> {
		const table = await historyTable();
		return await table.clear();
	}
}

async function collectTable() {
	return (await getStorageDatabase()).table<CollectRow>(STORAGE_TABLE.collect);
}

async function historyTable() {
	return (await getStorageDatabase()).table<HistoryRow>(STORAGE_TABLE.history);
}
