import { isUndefined } from '@wang-yige/utils';
import { StorageEngine } from '@/storage/engine';
import type { ParsedStorageSchema } from '@/storage/schema-parser';
import type { StorageRow } from '@/storage/types';

const DEFAULT_PREFIX = 'anime-video:storage:';
/** localStorage 通常有 5MB 左右的字符配额，留出余量给同源其它数据 */
const DEFAULT_MAX_CHARS = 4_000_000;
/** 淘汰后目标水位，避免刚好卡在边界反复触发 */
const TRIM_RATIO = 0.85;

interface LocalStorageOptions {
	prefix?: string;
	maxChars?: number;
}

/**
 * localStorage 引擎（兜底方案）。
 *
 * 一张表序列化为一个 JSON 数组，按行写入；容量判断基于所有受管键的字符数，
 * 超过预算时按 `updatedAt` 淘汰最久未更新的可淘汰行，不设置任何过期时间。
 * `persistent` 表（用户设置）永不参与淘汰。
 */
export class LocalStorageStorageEngine extends StorageEngine {
	readonly kind = 'local-storage' as const;
	private readonly prefix: string;
	private readonly maxChars: number;
	private schema: ParsedStorageSchema | null = null;

	constructor(options: LocalStorageOptions = {}) {
		super();
		this.prefix = options.prefix ?? DEFAULT_PREFIX;
		this.maxChars = options.maxChars ?? DEFAULT_MAX_CHARS;
	}

	async open(schema: ParsedStorageSchema) {
		this.schema = schema;
	}

	async get<T extends StorageRow>(table: string, key: string) {
		return this.readRows(table).find((row) => row.key === key) as T | undefined;
	}

	async set<T extends StorageRow>(table: string, row: T) {
		await this.setMany(table, [row]);
	}

	async setMany<T extends StorageRow>(table: string, rows: T[]) {
		if (rows.length === 0) {
			return;
		}
		const current = this.readRows(table);
		const indexByKey = new Map(current.map((row, index) => [row.key, index]));
		for (const row of rows) {
			const index = indexByKey.get(row.key);
			if (isUndefined(index)) {
				indexByKey.set(row.key, current.length);
				current.push(row);
			} else {
				current[index] = row;
			}
		}
		this.writeTable(table, current, true);
	}

	async delete(table: string, key: string) {
		await this.deleteMany(table, [key]);
	}

	async deleteMany(table: string, keys: string[]) {
		if (keys.length === 0) {
			return;
		}
		const removed = new Set(keys);
		const rows = this.readRows(table).filter((row) => !removed.has(row.key));
		this.writeTable(table, rows, true);
	}

	async list<T extends StorageRow>(table: string) {
		return this.readRows(table) as T[];
	}

	async clear(table: string) {
		const storage = getLocalStorage();
		if (!storage) {
			return;
		}
		try {
			storage.removeItem(this.storageKey(table));
		} catch {
			// 存储不可用时保持内存态可用
		}
	}

	async close() {}

	private readRows(table: string): StorageRow[] {
		const storage = getLocalStorage();
		if (!storage) {
			return [];
		}
		try {
			const raw = storage.getItem(this.storageKey(table));
			if (raw === null) {
				return [];
			}
			const parsed = JSON.parse(raw) as unknown;
			return Array.isArray(parsed) ? (parsed.filter(isStorageRow) as StorageRow[]) : [];
		} catch {
			return [];
		}
	}

	/**
	 * 写入一张表。
	 *
	 * 配额不足时先按 `updatedAt` 淘汰其它表的旧行再重试一次；仍失败则抛出，
	 * 由表门面标记待写并在下一次写入时重试。
	 */
	private writeTable(table: string, rows: StorageRow[], trim: boolean, allowEvict = true) {
		const storage = getLocalStorage();
		if (!storage) {
			return;
		}
		const storageKey = this.storageKey(table);
		const value = rows.length === 0 ? null : JSON.stringify(rows);
		try {
			if (value === null) {
				storage.removeItem(storageKey);
			} else {
				storage.setItem(storageKey, value);
			}
		} catch {
			if (!allowEvict) {
				throw new Error('localStorage quota exceeded');
			}
			this.evict([table]);
			if (value === null) {
				storage.removeItem(storageKey);
			} else {
				storage.setItem(storageKey, value);
			}
		}
		if (trim) {
			this.trim();
		}
	}

	/** 超过预算时按最久未更新淘汰，保留 persistent 表 */
	private trim() {
		const storage = getLocalStorage();
		const schema = this.schema;
		if (!storage || !schema) {
			return;
		}
		let total = this.totalSize(schema);
		if (total <= this.maxChars) {
			return;
		}
		const target = Math.floor(this.maxChars * TRIM_RATIO);
		const rowsByTable = new Map<string, StorageRow[]>();
		const candidates: Array<{ table: string; row: StorageRow; updatedAt: number }> = [];
		for (const table of schema.tables) {
			if (table.persistent) {
				continue;
			}
			const rows = this.readRows(table.name);
			rowsByTable.set(table.name, rows);
			for (const row of rows) {
				candidates.push({ table: table.name, row, updatedAt: row.updatedAt ?? 0 });
			}
		}
		candidates.sort((left, right) => left.updatedAt - right.updatedAt);
		for (const candidate of candidates) {
			if (total <= target) {
				break;
			}
			const rows = rowsByTable.get(candidate.table);
			if (!rows) {
				continue;
			}
			const index = rows.findIndex((row) => row.key === candidate.row.key);
			if (index === -1) {
				continue;
			}
			total -= estimateRow(candidate.row);
			rows.splice(index, 1);
		}
		for (const [table, rows] of rowsByTable) {
			try {
				this.writeTable(table, rows, false, false);
			} catch {
				// 单表释放失败不影响其它表，下一次写入会继续尝试
			}
		}
	}

	/** 写当前表失败时，按最久未更新从其它表释放空间，避免覆盖正在写入的行 */
	private evict(excludeTables: readonly string[]) {
		const schema = this.schema;
		const storage = getLocalStorage();
		if (!schema || !storage) {
			return;
		}
		const excluded = new Set(excludeTables);
		const target = Math.floor(this.maxChars * TRIM_RATIO);
		let total = this.totalSize(schema);
		const rowsByTable = new Map<string, StorageRow[]>();
		const candidates: Array<{ table: string; row: StorageRow; updatedAt: number }> = [];
		for (const table of schema.tables) {
			if (table.persistent || excluded.has(table.name)) {
				continue;
			}
			const rows = this.readRows(table.name);
			rowsByTable.set(table.name, rows);
			for (const row of rows) {
				candidates.push({ table: table.name, row, updatedAt: row.updatedAt ?? 0 });
			}
		}
		candidates.sort((left, right) => left.updatedAt - right.updatedAt);
		for (const candidate of candidates) {
			if (total <= target) {
				break;
			}
			const rows = rowsByTable.get(candidate.table);
			if (!rows) {
				continue;
			}
			const index = rows.findIndex((row) => row.key === candidate.row.key);
			if (index === -1) {
				continue;
			}
			total -= estimateRow(candidate.row);
			rows.splice(index, 1);
		}
		for (const [table, rows] of rowsByTable) {
			try {
				this.writeTable(table, rows, false, false);
			} catch {
				// 空间不足时由调用方的重试统一处理
			}
		}
	}

	private totalSize(schema: ParsedStorageSchema) {
		const storage = getLocalStorage();
		if (!storage) {
			return 0;
		}
		let size = 0;
		for (const table of schema.tables) {
			const key = this.storageKey(table.name);
			try {
				size += key.length + (storage.getItem(key)?.length ?? 0);
			} catch {
				// 忽略单个键读取失败
			}
		}
		return size;
	}

	private storageKey(table: string) {
		return `${this.prefix}${table}`;
	}
}

function getLocalStorage(): Storage | null {
	try {
		return typeof localStorage === 'undefined' ? null : localStorage;
	} catch {
		return null;
	}
}

function isStorageRow(value: unknown): value is StorageRow {
	return typeof value === 'object' && value !== null && typeof (value as StorageRow).key === 'string';
}

function estimateRow(row: StorageRow) {
	try {
		return JSON.stringify(row).length;
	} catch {
		return 0;
	}
}
