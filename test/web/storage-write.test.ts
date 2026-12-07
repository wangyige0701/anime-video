import { describe, expect, it } from 'vitest';
import { StorageDatabase } from '../../web/src/storage/database';
import type { ParsedStorageSchema } from '../../web/src/storage/schema-parser';
import type { StorageEngine, StorageEngineKind } from '../../web/src/storage/engine';
import type { StorageRow } from '../../web/src/storage/types';
import { STORAGE_TABLE } from '../../web/src/storage/schema';

/**
 * 模拟 IndexedDB 的写入约束：行数据必须能被结构化克隆。
 *
 * 真实浏览器里 `IDBObjectStore.put()` 遇到 Proxy 会抛 `DataCloneError`，
 * 而 `StorageTable` 把这个异常当作「稍后重试」吞掉，于是出现
 * 「保存成功、刷新后丢数据」。这里用同样的约束把回归钉在存储层。
 */
class CloneCheckingEngine implements StorageEngine {
	readonly kind: StorageEngineKind = 'indexed-db';
	private readonly tables = new Map<string, Map<string, StorageRow>>();
	/** 记录写入失败的次数，用例据此断言确实发生过失败而不是静默通过 */
	failures = 0;

	async open(_schema: ParsedStorageSchema) {}

	async get<T extends StorageRow>(table: string, key: string) {
		return this.tables.get(table)?.get(key) as T | undefined;
	}

	async set<T extends StorageRow>(table: string, row: T) {
		await this.setMany(table, [row]);
	}

	async setMany<T extends StorageRow>(table: string, rows: T[]) {
		try {
			for (const row of rows) {
				structuredClone(row);
			}
		} catch {
			this.failures++;
			throw new Error('DataCloneError');
		}
		const bucket = this.tables.get(table) ?? new Map<string, StorageRow>();
		this.tables.set(table, bucket);
		for (const row of rows) {
			bucket.set(row.key, row);
		}
	}

	async delete(table: string, key: string) {
		await this.deleteMany(table, [key]);
	}

	async deleteMany(table: string, keys: string[]) {
		const bucket = this.tables.get(table);
		for (const key of keys) {
			bucket?.delete(key);
		}
	}

	async list<T extends StorageRow>(table: string) {
		return [...(this.tables.get(table)?.values() ?? [])] as T[];
	}

	async clear(table: string) {
		this.tables.delete(table);
	}

	async close() {}
}

/** 与 `ref([]).value` / `reactive()` 同性质：写入时表现为不可结构化克隆的代理对象 */
function proxyLike<T extends object>(value: T) {
	return new Proxy(value, {});
}

type SettingRow = StorageRow & { value: unknown };

describe('存储写入：响应式对象落盘', () => {
	it('写入 Proxy 包裹的行不会丢数据（DataCloneError 不再被吞）', async () => {
		const engine = new CloneCheckingEngine();
		const database = new StorageDatabase(engine);
		await database.open();
		const table = database.table<SettingRow>(STORAGE_TABLE.settings);

		await table.set({
			key: 'indexFilter',
			value: proxyLike({ mode: 'types', displayMode: 'season', types: proxyLike([] as number[]) }),
		});

		// 写入没有因此失败，落盘的是纯数据而不是 Proxy
		expect(engine.failures).toBe(0);
		const stored = await engine.get<SettingRow>(STORAGE_TABLE.settings, 'indexFilter');
		expect(stored?.value).toEqual({ mode: 'types', displayMode: 'season', types: [] });
		expect(() => structuredClone(stored)).not.toThrow();
	});

	it('同一份快照可以被新数据库实例读回（刷新后仍在）', async () => {
		const engine = new CloneCheckingEngine();
		const first = new StorageDatabase(engine);
		await first.open();
		await first.table<SettingRow>(STORAGE_TABLE.settings).set({
			key: 'indexFilter',
			value: proxyLike({ sortMode: 'name', statuses: proxyLike([2, 3]) }),
		});

		const second = new StorageDatabase(engine);
		await second.open();
		const row = await second.table<SettingRow>(STORAGE_TABLE.settings).get('indexFilter');
		expect(row?.value).toEqual({ sortMode: 'name', statuses: [2, 3] });
	});
});
