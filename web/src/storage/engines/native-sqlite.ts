import { isUndefined } from '@wang-yige/utils';
import { StorageEngine } from '@/storage/engine';
import {
	buildAddColumnSql,
	type ParsedStorageColumn,
	type ParsedStorageSchema,
	type ParsedStorageTable,
} from '@/storage/schema-parser';
import type { StorageRow } from '@/storage/types';
import { callNative, type NativeShellBridge } from '@/native/bridge';

/** 引擎保留列：由表缓存在写入时补上，不在 schema.columns 里声明 */
const UPDATED_AT = 'updatedAt';

interface QueryResult {
	ok?: boolean;
	message?: string;
	rows?: Record<string, unknown>[];
}

/**
 * 原生 SQLite 引擎（安卓壳 / 未来的 Electron）。
 *
 * 只把「拼好的 SQL + 参数」交给原生层，不引入 SQL 解析或 ORM：
 * 建表语句直接来自 `schema-parser` 的产物，两端共用同一份 DDL。
 *
 * 三个刻意的选择：
 * - 用 `INSERT OR REPLACE` 而不是 `ON CONFLICT DO UPDATE`：Android 内置 SQLite 在
 *   API 30 以下低于 3.24，UPSERT 语法不存在；代价是写入必须给出全部列。
 * - 批量写入包在一次 `exec` 里，由壳侧开事务：逐条跨桥调用在 60 次/秒的进度写入下
 *   会把 WebView 的 JS 线程拖住。
 * - 桥不可用时直接抛错，由 `StorageDatabase` 的调用方决定回退，不在引擎里兜底。
 */
export class NativeSqliteStorageEngine extends StorageEngine {
	readonly kind = 'sqlite' as const;
	private schema: ParsedStorageSchema | null = null;

	constructor(private readonly bridge: NativeShellBridge) {
		super();
	}

	async open(schema: ParsedStorageSchema) {
		this.schema = schema;
		this.exec(schema.sql.map((sql) => ({ sql })));
		this.ensureColumns(schema);
	}

	/**
	 * 给既有表补上 schema 新增的列。
	 *
	 * `CREATE TABLE IF NOT EXISTS` 只建新表：老库的表不会因为 schema 多了一列就自动
	 * 变化，之后带新列的写入会整条失败（同步偏好的 `alignHint` 就是踩了这个）。这里
	 * 逐表读 `PRAGMA table_info` 比对列名，缺的列用 `ALTER TABLE ... ADD COLUMN` 补上。
	 * 只加不删改：删列需要重建表，不在启动路径里做。
	 *
	 * 查不到任何列信息时直接跳过：建表语句刚执行过，真实表至少会有主键列；返回空行
	 * 只可能是桥不支持 PRAGMA 或桩环境，此时盲目补列反而会把所有列都当成缺列。
	 */
	private ensureColumns(schema: ParsedStorageSchema) {
		for (const table of schema.tables) {
			const existing = this.query(`PRAGMA table_info(${quote(table.name)})`);
			if (!existing.length) {
				continue;
			}
			const names = new Set(existing.map((row) => String(row.name)));
			for (const column of table.columns) {
				if (!names.has(column.name)) {
					this.exec([{ sql: buildAddColumnSql(table.name, column) }]);
				}
			}
		}
	}

	async get<T extends StorageRow>(table: string, key: string) {
		const definition = this.requireTable(table);
		const rows = this.query(`SELECT * FROM ${quote(table)} WHERE ${quote(definition.primaryKey)} = ?`, [key]);
		const row = rows[0];
		return row ? decodeRow<T>(definition, row) : void 0;
	}

	async set<T extends StorageRow>(table: string, row: T) {
		await this.setMany(table, [row]);
	}

	async setMany<T extends StorageRow>(table: string, rows: T[]) {
		if (rows.length === 0) {
			return;
		}
		const definition = this.requireTable(table);
		this.exec(rows.map((row) => encodeRow(definition, row)));
	}

	async delete(table: string, key: string) {
		await this.deleteMany(table, [key]);
	}

	async deleteMany(table: string, keys: string[]) {
		if (keys.length === 0) {
			return;
		}
		this.requireTable(table);
		const placeholders = keys.map(() => '?').join(', ');
		this.exec([{ sql: `DELETE FROM ${quote(table)} WHERE "key" IN (${placeholders})`, args: [...keys] }]);
	}

	async list<T extends StorageRow>(table: string) {
		const definition = this.requireTable(table);
		return this.query(`SELECT * FROM ${quote(table)}`).map((row) => decodeRow<T>(definition, row));
	}

	async clear(table: string) {
		this.requireTable(table);
		this.exec([{ sql: `DELETE FROM ${quote(table)}` }]);
	}

	/** 连接由壳持有，页面侧不需要关闭；保留方法以满足引擎接口 */
	async close() {
		void 0;
	}

	private requireTable(table: string) {
		const definition = this.schema?.tableMap.get(table);
		if (!definition) {
			throw new Error(`[storage] 未定义的表：${table}`);
		}
		return definition;
	}

	private exec(statements: { sql: string; args?: unknown[] }[]) {
		const result = callNative((bridge) =>
			(bridge.dbExec as NonNullable<NativeShellBridge['dbExec']>)(JSON.stringify({ statements })),
		);
		if (!result?.ok) {
			throw new Error(result?.message ?? '[storage] 原生 SQLite 写入失败');
		}
	}

	private query(sql: string, args: unknown[] = []) {
		const result = callNative((bridge) =>
			(bridge.dbQuery as NonNullable<NativeShellBridge['dbQuery']>)(JSON.stringify({ sql, args })),
		);
		if (!result?.ok) {
			throw new Error(result?.message ?? '[storage] 原生 SQLite 查询失败');
		}
		// `callNative` 只保证 ok 字段，rows 由本引擎按约定读取
		const rows = (result as QueryResult).rows;
		return Array.isArray(rows) ? rows : [];
	}
}

/**
 * 行编码为一条写语句。
 *
 * 缺列的值按类型补默认值而不是 null：非可选列在 DDL 里是 `NOT NULL`，
 * 用 null 会整条失败；补默认值至少能保住 `key` 与已写字段。
 */
function encodeRow(definition: ParsedStorageTable, row: StorageRow) {
	const columns = [...definition.columns.map((column) => column.name), UPDATED_AT];
	const args = definition.columns.map((column) => encodeValue(column, row[column.name]));
	args.push(typeof row[UPDATED_AT] === 'number' ? row[UPDATED_AT] : Date.now());
	const placeholders = columns.map(() => '?').join(', ');
	return {
		sql: `INSERT OR REPLACE INTO ${quote(definition.name)} (${columns.map(quote).join(', ')}) VALUES (${placeholders})`,
		args,
	};
}

function encodeValue(column: ParsedStorageColumn, value: unknown) {
	if (column.type === 'json') {
		return isUndefined(value) ? null : JSON.stringify(value);
	}
	if (column.type === 'boolean') {
		return isUndefined(value) || value === null ? 0 : value ? 1 : 0;
	}
	if (column.type === 'number') {
		const numeric = Number(value);
		if (Number.isFinite(numeric)) {
			return numeric;
		}
		return column.optional ? null : 0;
	}
	if (isUndefined(value) || value === null) {
		return column.optional ? null : '';
	}
	return String(value);
}

function decodeRow<T extends StorageRow>(definition: ParsedStorageTable, raw: Record<string, unknown>) {
	const row: Record<string, unknown> = {};
	for (const column of definition.columns) {
		const value = decodeValue(column, raw[column.name]);
		if (!isUndefined(value)) {
			row[column.name] = value;
		}
	}
	const updatedAt = raw[UPDATED_AT];
	if (typeof updatedAt === 'number') {
		row[UPDATED_AT] = updatedAt;
	}
	return row as T;
}

function decodeValue(column: ParsedStorageColumn, value: unknown) {
	if (value === null || isUndefined(value)) {
		return void 0;
	}
	if (column.type === 'json') {
		if (typeof value !== 'string') {
			return value;
		}
		try {
			return JSON.parse(value);
		} catch {
			// 写入端已经 stringify，读不回来只可能是外部改库；按空值处理而不是抛错
			return void 0;
		}
	}
	if (column.type === 'boolean') {
		return value === 1 || value === true || value === '1';
	}
	if (column.type === 'number') {
		const numeric = Number(value);
		return Number.isFinite(numeric) ? numeric : void 0;
	}
	return String(value);
}

function quote(identifier: string) {
	return `"${identifier.replace(/"/g, '""')}"`;
}
