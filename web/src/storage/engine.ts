import type { ParsedStorageSchema } from './schema-parser';
import type { StorageRow } from './types';

export type StorageEngineKind = 'local-storage' | 'indexed-db' | 'sqlite';

/**
 * 存储引擎抽象。
 *
 * 每个引擎只负责「按表读写行」，不关心业务字段含义：
 * - 浏览器端实现 localStorage / IndexedDB；
 * - 后续 Electron / 安卓外壳在框架层实现 SQLite，只要暴露同一组异步方法；
 * - 引擎抛出的异常由 `StorageTable` 统一吞掉并返回失败，不阻塞播放。
 */
export abstract class StorageEngine {
	abstract readonly kind: StorageEngineKind;

	/** 打开连接、按 schema 建表/建索引；失败表示该引擎不可用 */
	abstract open(schema: ParsedStorageSchema): Promise<void>;

	abstract get<T extends StorageRow>(table: string, key: string): Promise<T | undefined>;

	abstract set<T extends StorageRow>(table: string, row: T): Promise<void>;

	/** 批量写入；迁移与批量更新用，减少 localStorage 整表重复序列化 */
	abstract setMany<T extends StorageRow>(table: string, rows: T[]): Promise<void>;

	abstract delete(table: string, key: string): Promise<void>;

	/** 批量删除，语义同 `setMany` */
	abstract deleteMany(table: string, keys: string[]): Promise<void>;

	abstract list<T extends StorageRow>(table: string): Promise<T[]>;

	abstract clear(table: string): Promise<void>;

	abstract close(): Promise<void>;
}
