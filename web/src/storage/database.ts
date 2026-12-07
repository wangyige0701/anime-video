import { PLAYER_STORAGE_SCHEMA } from './schema';
import { parseStorageSchema, type ParsedStorageSchema, type ParsedStorageTable } from './schema-parser';
import type { StorageEngine } from './engine';
import type { StorageRow } from './types';

/**
 * 表级读写门面。
 *
 * 表内行缓存在内存里，读先读缓存；写入按表定义的 `flushDelay` 合并，
 * 因此 timeupdate 等高频写入不会每帧都落盘。写入失败时返回 false 并把
 * 行重新标记为待写，调用方无需要处理异常。
 */
export class StorageTable<T extends StorageRow> {
	private readonly rows = new Map<string, T>();
	private readonly pending = new Set<string>();
	private loaded = false;
	private timer: ReturnType<typeof setTimeout> | null = null;
	private flushing: Promise<boolean> | null = null;
	private waiters: Array<(success: boolean) => void> = [];

	constructor(
		private readonly engine: StorageEngine,
		private readonly definition: ParsedStorageTable,
		private readonly ready: () => Promise<void>,
	) {}

	async get(key: string): Promise<T | undefined> {
		await this.load();
		return this.rows.get(key);
	}

	async list(): Promise<T[]> {
		await this.load();
		return [...this.rows.values()];
	}

	async set(row: T): Promise<boolean> {
		return await this.setMany([row]);
	}

	async setMany(rows: readonly T[]): Promise<boolean> {
		await this.load();
		for (const row of rows) {
			const next = { ...row, updatedAt: Date.now() } as T;
			this.rows.set(next.key, next);
			this.pending.add(next.key);
		}
		return this.schedule();
	}

	async delete(key: string): Promise<boolean> {
		return await this.deleteMany([key]);
	}

	async deleteMany(keys: readonly string[]): Promise<boolean> {
		await this.load();
		for (const key of keys) {
			this.rows.delete(key);
			this.pending.add(key);
		}
		return this.schedule();
	}

	async clear(): Promise<boolean> {
		await this.load();
		this.cancelTimer();
		this.rows.clear();
		this.pending.clear();
		try {
			await this.engine.clear(this.definition.name);
			this.resolve(true);
			return true;
		} catch {
			this.resolve(false);
			return false;
		}
	}

	/** 立即冲刷待写行；测试与退出前可显式调用 */
	async flush(): Promise<boolean> {
		this.cancelTimer();
		if (this.flushing) {
			return await this.flushing;
		}
		const keys = [...this.pending];
		if (keys.length === 0) {
			this.resolve(true);
			return true;
		}
		this.pending.clear();
		const waiters = this.waiters;
		this.waiters = [];
		this.flushing = this.writeKeys(keys);
		const success = await this.flushing;
		this.flushing = null;
		for (const resolve of waiters) {
			resolve(success);
		}
		if (this.pending.size > 0) {
			this.scheduleFlush();
		}
		return success;
	}

	/** 冲刷并释放定时器与缓存；关闭数据库时调用，避免待写数据随实例销毁丢失 */
	async dispose() {
		this.cancelTimer();
		if (this.flushing) {
			await this.flushing;
		}
		await this.flush();
		this.cancelTimer();
		this.pending.clear();
		this.rows.clear();
		this.loaded = false;
		this.resolve(false);
	}

	private async load() {
		if (this.loaded) {
			return;
		}
		await this.ready();
		try {
			const rows = await this.engine.list<T>(this.definition.name);
			for (const row of rows) {
				if (typeof row?.key === 'string') {
					this.rows.set(row.key, row);
				}
			}
			this.loaded = true;
		} catch {
			// 引擎暂不可用时保持未加载，下次读取会重试
		}
	}

	private async writeKeys(keys: readonly string[]) {
		const rows: T[] = [];
		const deletes: string[] = [];
		for (const key of keys) {
			const row = this.rows.get(key);
			if (row) {
				rows.push(toPersistableRow(row));
			} else {
				deletes.push(key);
			}
		}
		try {
			if (rows.length > 0) {
				await this.engine.setMany(this.definition.name, rows);
			}
			if (deletes.length > 0) {
				await this.engine.deleteMany(this.definition.name, deletes);
			}
			return true;
		} catch {
			// 写入失败的行重新排队，下次写入或显式 flush 时重试
			for (const key of keys) {
				this.pending.add(key);
			}
			return false;
		}
	}

	private schedule() {
		const promise = new Promise<boolean>((resolve) => {
			this.waiters.push(resolve);
		});
		this.scheduleFlush();
		return promise;
	}

	private scheduleFlush() {
		this.cancelTimer();
		this.timer = setTimeout(() => {
			this.timer = null;
			void this.flush();
		}, this.definition.flushDelay);
	}

	private cancelTimer() {
		if (this.timer !== null) {
			clearTimeout(this.timer);
			this.timer = null;
		}
	}

	private resolve(success: boolean) {
		const waiters = this.waiters;
		this.waiters = [];
		for (const waiter of waiters) {
			waiter(success);
		}
	}
}

/**
 * 存储数据库：持有一个引擎，按 schema 创建表门面。
 *
 * 同一个表名只创建一个实例，保证表缓存与待写队列共享；切换引擎必须新建
 * 数据库实例，不能在中途替换，否则旧缓存会和新引擎分叉。
 */
export class StorageDatabase {
	public readonly schema: ParsedStorageSchema;
	private readonly ready: Promise<void>;
	private readonly tables = new Map<string, StorageTable<StorageRow>>();

	constructor(
		public readonly engine: StorageEngine,
		schema = PLAYER_STORAGE_SCHEMA,
	) {
		this.schema = parseStorageSchema(schema);
		this.ready = engine.open(this.schema);
	}

	async open(): Promise<void> {
		await this.ready;
	}

	table<T extends StorageRow>(name: string): StorageTable<T> {
		const definition = this.schema.tableMap.get(name);
		if (!definition) {
			throw new Error(`[storage] 未定义的表：${name}`);
		}
		let table = this.tables.get(name);
		if (!table) {
			table = new StorageTable<StorageRow>(this.engine, definition, () => this.ready);
			this.tables.set(name, table);
		}
		return table as StorageTable<T>;
	}

	get kind() {
		return this.engine.kind;
	}

	/**
	 * 冲刷所有表的待写行。
	 *
	 * 写入按表防抖合并（最长 500ms），页面隐藏或即将卸载时调用一次，
	 * 避免这段时间内的进度随进程回收一起丢失。
	 */
	async flush() {
		let success = true;
		for (const table of this.tables.values()) {
			success = (await table.flush()) && success;
		}
		return success;
	}

	async close(): Promise<void> {
		await this.ready.catch(() => void 0);
		for (const table of this.tables.values()) {
			await table.dispose();
		}
		await this.engine.close();
		this.tables.clear();
	}
}

/**
 * 落盘前把行数据转成纯 JSON 值。
 *
 * 调用方经常直接把响应式数据递进来（`ref([]).value`、`reactive()` 对象都是 Proxy）。
 * IndexedDB 的结构化克隆对 Proxy 会抛 `DataCloneError`，而这个错误在写入队列里被
 * 当作「稍后重试」吞掉，最终表现是**保存返回成功、刷新后数据消失**，极难排查
 * （首页筛选与排序状态就踩过这一个）。schema 里的列全是 JSON 类型，localStorage 引擎
 * 本来也走 JSON 序列化，所以在这里统一做一次既安全又能让两个引擎行为一致。
 *
 * 序列化失败（循环引用等）时退回原始行：宁可让该引擎报错，也不静默丢掉整批写入。
 */
function toPersistableRow<T extends StorageRow>(row: T): T {
	try {
		return JSON.parse(JSON.stringify(row)) as T;
	} catch {
		return row;
	}
}
