import { StorageDatabase } from './database';
import { IndexedDbStorageEngine } from './engines/indexed-db';
import { LocalStorageStorageEngine } from './engines/local-storage';
import { resetObsoleteStorage } from './reset';

let defaultDatabase: Promise<StorageDatabase> | null = null;
let overrideDatabase: StorageDatabase | null = null;

/**
 * 获取应用存储数据库。
 *
 * 默认优先 IndexedDB；不支持或打开失败时回退 localStorage。
 * 后续 Electron / 安卓外壳可以在框架层提供 SQLite 引擎，通过
 * `setStorageDatabase(new StorageDatabase(new NativeSqliteEngine(bridge)))`
 * 替换，业务层仍只依赖表接口。
 */
export function getStorageDatabase(): Promise<StorageDatabase> {
	if (overrideDatabase) {
		return Promise.resolve(overrideDatabase);
	}
	defaultDatabase ??= createDefaultDatabase();
	return defaultDatabase;
}

/**
 * 替换默认数据库。
 *
 * 必须在业务首次读写前调用；传入 null 仅用于测试恢复。已经打开的默认
 * 数据库不会被自动关闭，切换方需要自行负责。
 */
export function setStorageDatabase(database: StorageDatabase | null) {
	overrideDatabase = database;
}

/** 应用挂载后可主动预热，提前暴露 IndexedDB 不可用并完成回退 */
export async function initializeStorage() {
	await getStorageDatabase();
}

/**
 * 冲刷待写数据。
 *
 * 页面隐藏或即将卸载时调用。数据库还没打开过就直接返回：退出路径上不要再反向
 * 创建数据库，那只会让卸载更慢，也没有待写数据可刷。
 */
export async function flushStorage() {
	if (overrideDatabase) {
		await overrideDatabase.flush();
		return;
	}
	if (!defaultDatabase) {
		return;
	}
	const database = await defaultDatabase.catch(() => null);
	await database?.flush();
}

async function createDefaultDatabase(): Promise<StorageDatabase> {
	resetObsoleteStorage();
	if (IndexedDbStorageEngine.isSupported()) {
		const engine = new IndexedDbStorageEngine();
		const database = new StorageDatabase(engine);
		try {
			await database.open();
			return database;
		} catch (error) {
			console.warn('[storage] IndexedDB 不可用，回退 localStorage', error);
			await engine.close().catch(() => void 0);
		}
	}
	const database = new StorageDatabase(new LocalStorageStorageEngine());
	await database.open();
	return database;
}

export { StorageDatabase } from './database';
export { STORAGE_TABLE, PLAYER_STORAGE_SCHEMA } from './schema';
export type { StorageRow, StorageSchema, StorageTableDefinition } from './types';
export type { StorageEngine, StorageEngineKind } from './engine';
