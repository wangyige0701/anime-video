export type StorageValueType = 'string' | 'number' | 'boolean' | 'json';

/** 表字段定义；主键固定为 string 类型，供 localStorage / IndexedDB / SQLite 共用 */
export interface StorageColumnDefinition {
	name: string;
	type: StorageValueType;
	/** 表只能有一个主键列 */
	primary?: boolean;
	/** 是否为该列建立索引；localStorage 引擎忽略索引，只做全表扫描 */
	index?: boolean;
	/** SQLite DDL 中是否允许为空 */
	optional?: boolean;
}

export interface StorageTableDefinition {
	name: string;
	columns: StorageColumnDefinition[];
	/** 容量淘汰时保留（用户显式设置），默认参与淘汰 */
	persistent?: boolean;
	/** 合并写入延迟，默认 200ms；高频进度写入可调大 */
	flushDelay?: number;
}

export interface StorageSchema {
	version: number;
	tables: StorageTableDefinition[];
}

/**
 * 引擎层统一行结构。
 *
 * `key` 是主键；`updatedAt` 由表缓存在写入时补上，仅用于 localStorage 的
 * 容量淘汰排序，不再承担「过期时间」语义。
 */
export type StorageRow = {
	key: string;
	updatedAt?: number;
} & Record<string, unknown>;
