import { StorageEngine } from '@/storage/engine';
import type { ParsedStorageSchema } from '@/storage/schema-parser';
import type { StorageRow } from '@/storage/types';

const DEFAULT_DATABASE_NAME = 'anime-video-storage';

interface IndexedDbOptions {
	name?: string;
}

/**
 * IndexedDB 引擎（默认方案）。
 *
 * 每个 schema 表对应一个对象仓库，主键为 `key`；schema 中的 `index` 列和
 * `updatedAt` 都建立索引，方便后续按系列清理或做容量统计。容量管理交给浏览器，
 * 不做 localStorage 那样的主动淘汰。
 */
export class IndexedDbStorageEngine extends StorageEngine {
	readonly kind = 'indexed-db' as const;
	private readonly databaseName: string;
	private db: IDBDatabase | null = null;

	constructor(options: IndexedDbOptions = {}) {
		super();
		this.databaseName = options.name ?? DEFAULT_DATABASE_NAME;
	}

	static isSupported() {
		return typeof indexedDB !== 'undefined';
	}

	async open(schema: ParsedStorageSchema) {
		if (!IndexedDbStorageEngine.isSupported()) {
			throw new Error('IndexedDB is not supported');
		}
		this.db = await new Promise<IDBDatabase>((resolve, reject) => {
			const request = indexedDB.open(this.databaseName, schema.version);
			request.onupgradeneeded = () => {
				this.upgrade(request.result, request.transaction, schema);
			};
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'));
			request.onblocked = () => reject(new Error('IndexedDB upgrade blocked'));
		});
	}

	async get<T extends StorageRow>(table: string, key: string) {
		return await this.run<T | undefined>(table, 'readonly', (store) => store.get(key));
	}

	async set<T extends StorageRow>(table: string, row: T) {
		await this.setMany(table, [row]);
	}

	async setMany<T extends StorageRow>(table: string, rows: T[]) {
		if (rows.length === 0) {
			return;
		}
		await this.runMany(table, 'readwrite', (store) => {
			for (const row of rows) {
				store.put(row);
			}
		});
	}

	async delete(table: string, key: string) {
		await this.deleteMany(table, [key]);
	}

	async deleteMany(table: string, keys: string[]) {
		if (keys.length === 0) {
			return;
		}
		await this.runMany(table, 'readwrite', (store) => {
			for (const key of keys) {
				store.delete(key);
			}
		});
	}

	async list<T extends StorageRow>(table: string) {
		return await this.run<T[]>(table, 'readonly', (store) => store.getAll());
	}

	async clear(table: string) {
		await this.run(table, 'readwrite', (store) => store.clear());
	}

	async close() {
		this.db?.close();
		this.db = null;
	}

	private upgrade(db: IDBDatabase, transaction: IDBTransaction | null, schema: ParsedStorageSchema) {
		for (const table of schema.tables) {
			const store = db.objectStoreNames.contains(table.name)
				? transaction!.objectStore(table.name)
				: db.createObjectStore(table.name, { keyPath: table.primaryKey });
			for (const index of [...table.indexes, 'updatedAt']) {
				if (!store.indexNames.contains(index)) {
					store.createIndex(index, index, { unique: false });
				}
			}
		}
	}

	private async runMany(
		table: string,
		mode: IDBTransactionMode,
		operation: (store: IDBObjectStore) => void,
	): Promise<void> {
		const db = this.db;
		if (!db) {
			throw new Error('IndexedDB is not open');
		}
		await new Promise<void>((resolve, reject) => {
			const transaction = db.transaction(table, mode);
			operation(transaction.objectStore(table));
			transaction.oncomplete = () => resolve();
			transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed'));
			transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
		});
	}

	private async run<T>(
		table: string,
		mode: IDBTransactionMode,
		operation: (store: IDBObjectStore) => IDBRequest<T>,
	): Promise<T> {
		const db = this.db;
		if (!db) {
			throw new Error('IndexedDB is not open');
		}
		return await new Promise<T>((resolve, reject) => {
			const transaction = db.transaction(table, mode);
			const request = operation(transaction.objectStore(table));
			request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
			transaction.oncomplete = () => resolve(request.result);
			transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed'));
			transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
		});
	}
}
