import type { StorageColumnDefinition, StorageSchema, StorageTableDefinition, StorageValueType } from './types';

export interface ParsedStorageColumn extends StorageColumnDefinition {
	primary: boolean;
	index: boolean;
	optional: boolean;
}

export interface ParsedStorageTable {
	name: string;
	columns: ParsedStorageColumn[];
	primaryKey: string;
	indexes: string[];
	persistent: boolean;
	flushDelay: number;
}

export interface ParsedStorageSchema {
	version: number;
	tables: ParsedStorageTable[];
	tableMap: Map<string, ParsedStorageTable>;
	/** SQLite 建表语句；Electron / 安卓原生层可直接执行 */
	sql: string[];
}

const DEFAULT_FLUSH_DELAY = 200;
const UPDATED_AT_COLUMN = 'updatedAt';

/**
 * 解析并校验表结构。
 *
 * 三种引擎共用同一份结果：
 * - IndexedDB 用 `tables` 建对象仓库与索引；
 * - localStorage 用 `tables` 做序列化与容量淘汰；
 * - 原生 SQLite 直接执行 `sql`。
 */
export function parseStorageSchema(schema: StorageSchema): ParsedStorageSchema {
	if (!Number.isInteger(schema.version) || schema.version <= 0) {
		throw new Error('[storage] schema.version 必须是正整数');
	}
	const tableMap = new Map<string, ParsedStorageTable>();
	const tables = schema.tables.map((table) => parseTable(table, tableMap));
	return {
		version: schema.version,
		tables,
		tableMap,
		sql: tables.flatMap(buildTableSql),
	};
}

function parseTable(table: StorageTableDefinition, tableMap: Map<string, ParsedStorageTable>): ParsedStorageTable {
	if (!table.name) {
		throw new Error('[storage] 表名不能为空');
	}
	if (tableMap.has(table.name)) {
		throw new Error(`[storage] 表名重复：${table.name}`);
	}
	const columns = table.columns.map((column) => parseColumn(column, table.name));
	const primaryColumns = columns.filter((column) => column.primary);
	if (primaryColumns.length !== 1) {
		throw new Error(`[storage] 表 ${table.name} 必须且只能有一个主键列`);
	}
	const primaryKey = primaryColumns[0]!.name;
	if (primaryColumns[0]!.type !== 'string') {
		throw new Error(`[storage] 表 ${table.name} 的主键必须是 string`);
	}
	const parsed: ParsedStorageTable = {
		name: table.name,
		columns,
		primaryKey,
		indexes: columns.filter((column) => column.index && !column.primary).map((column) => column.name),
		persistent: table.persistent === true,
		flushDelay: table.flushDelay ?? DEFAULT_FLUSH_DELAY,
	};
	tableMap.set(table.name, parsed);
	return parsed;
}

function parseColumn(column: StorageColumnDefinition, table: string): ParsedStorageColumn {
	if (!column.name) {
		throw new Error(`[storage] 表 ${table} 存在空字段名`);
	}
	if (column.name === UPDATED_AT_COLUMN) {
		throw new Error(`[storage] ${UPDATED_AT_COLUMN} 是引擎保留字段，不能自定义`);
	}
	return {
		...column,
		primary: column.primary === true,
		index: column.index === true,
		optional: column.optional === true,
	};
}

function buildTableSql(table: ParsedStorageTable) {
	const definitions = table.columns.map((column) => {
		const parts = [`"${column.name}"`, sqlType(column.type)];
		if (column.primary) {
			parts.push('PRIMARY KEY');
		} else if (!column.optional) {
			parts.push('NOT NULL');
		}
		return parts.join(' ');
	});
	definitions.push(`"${UPDATED_AT_COLUMN}" INTEGER NOT NULL`);

	const statements = [`CREATE TABLE IF NOT EXISTS "${table.name}" (${definitions.join(', ')});`];
	for (const index of table.indexes) {
		statements.push(`CREATE INDEX IF NOT EXISTS "idx_${table.name}_${index}" ON "${table.name}" ("${index}");`);
	}
	statements.push(
		`CREATE INDEX IF NOT EXISTS "idx_${table.name}_${UPDATED_AT_COLUMN}" ON "${table.name}" ("${UPDATED_AT_COLUMN}");`,
	);
	return statements;
}

function sqlType(type: StorageValueType) {
	switch (type) {
		case 'number':
			return 'REAL';
		case 'boolean':
			return 'INTEGER';
		case 'json':
		case 'string':
		default:
			return 'TEXT';
	}
}

/**
 * 给已有表补一列的 SQLite 语句（`ALTER TABLE ... ADD COLUMN`）。
 *
 * 原生 SQLite 的 `CREATE TABLE IF NOT EXISTS` 只建新表：老库上的表不会因为 schema
 * 多了一列就自动变化，之后带新列的写入会整条失败。非空列必须给默认值，否则老表里
 * 已有的行无法满足 `NOT NULL`；默认值按类型取「空值」——字符串与 JSON 给空串、
 * 数字与布尔给 0（JSON 空串在读取端按解析失败处理，等价于未设置）。
 */
export function buildAddColumnSql(table: string, column: ParsedStorageColumn) {
	const parts = [`"${column.name}"`, sqlType(column.type)];
	if (!column.optional) {
		parts.push('NOT NULL', `DEFAULT ${columnDefaultSql(column.type)}`);
	}
	return `ALTER TABLE "${table}" ADD COLUMN ${parts.join(' ')};`;
}

function columnDefaultSql(type: StorageValueType) {
	switch (type) {
		case 'number':
		case 'boolean':
			return '0';
		case 'json':
		case 'string':
		default:
			return "''";
	}
}
