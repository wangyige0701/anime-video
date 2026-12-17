import fs from 'node:fs/promises';
import path from 'node:path';
import { isArray, isObject } from '@wang-yige/utils';
import { isFileExist } from '~server/src/utils/fs';
import { isEqual } from '~server/src/utils/is';

/** 负责 JSON 配置文件的读取、代理修改和防抖持久化。 */
export class Data<T extends object> {
	private static delayTime = __APP_CONFIG__.server.dataFileSaveDelay;
	// 相同配置路径在进程内共享一个实例，避免多套保存队列同时写入同一文件。
	private static cache: Map<string, Data<any>> = new Map();
	// 代理会递归包装嵌套对象；用 WeakMap 保证同一原始对象只生成一次代理且可被回收。
	private static proxyMap: WeakMap<object, object> = new WeakMap();

	public static instance<T extends object>(configPath: string, defaultContent: T = [] as T) {
		return new Data<T>(configPath, defaultContent);
	}

	/**
	 * 丢弃指定路径的进程内实例与已排期的写盘。
	 *
	 * 用于「文件被整体删除或重建」的场景（测试夹具、迁移后重载）：缓存里的代理仍指向旧对象，
	 * 不丢弃就会把旧数据写回新文件。未落盘的修改一并丢弃，调用方会在新一轮读取里拿到磁盘版本。
	 */
	public static discard(configPath: string) {
		const resolvedPath = path.resolve(configPath);
		const instance = Data.cache.get(resolvedPath);
		if (!instance) {
			return Promise.resolve();
		}
		Data.cache.delete(resolvedPath);
		return instance.cancelScheduledSave();
	}

	private async cancelScheduledSave() {
		// 实例被丢弃后，旧引用（业务层持有的 LibraryRoot / Series）仍可能调用 save() 或触发标脏；
		// 用 disposed 让这些迟到写入全部空转，避免它们撞到已经被删除的目录。
		this.disposed = true;
		if (this.saveTimeout) {
			clearTimeout(this.saveTimeout);
			this.saveTimeout = void 0;
		}
		// 在途写盘不能中断：调用方随后会删除目录，先等它落完，避免写文件撞到已删除的路径。
		while (this.isSaveWorking) {
			await new Promise((resolve) => setTimeout(resolve, 5));
		}
		for (const waiter of this.saveWaiters.splice(0)) {
			waiter.resolve();
		}
		this.isDirty = false;
	}

	private configPath!: string;
	private tmpPath!: string;
	private data!: Promise<T>;

	constructor(
		configPath: string,
		private defaultContent: T,
	) {
		const resolvedPath = path.resolve(configPath);
		if (Data.cache.has(resolvedPath)) {
			// 构造函数允许直接返回已存在实例，保证调用方始终写入同一份内存数据。
			return Data.cache.get(resolvedPath)! as Data<T>;
		}
		Data.cache.set(resolvedPath, this);

		this.configPath = resolvedPath;
		this.tmpPath = path.join(path.dirname(this.configPath), `${path.basename(this.configPath)}.tmp`);
		this.data = this.doRead();
	}

	private proxy<P extends object>(data: P): P {
		if (Data.proxyMap.has(data)) {
			return Data.proxyMap.get(data)! as P;
		}

		const proxy = new Proxy<P>(data, {
			get: (target, prop, receiver) => {
				const value = Reflect.get(target, prop, receiver);
				// 嵌套对象和数组也必须代理，才能感知如 config.items.push() 的修改。
				return isObject(value) || isArray(value) ? this.proxy(value) : value;
			},
			set: (target, prop, value, receiver) => {
				const oldValue = Reflect.get(target, prop, receiver);
				// 值没有实际变化时不增加版本号，也不会触发无意义的磁盘写入；
				// 同引用直接跳过深比较（原地改写后把同一个数组/对象再写回很常见）。
				if (oldValue === value || isEqual(oldValue, value)) {
					return true;
				}
				const result = Reflect.set(target, prop, value, receiver);
				if (result) {
					this.markDirty();
				}
				return result;
			},
			deleteProperty: (target, prop) => {
				if (!Reflect.has(target, prop)) {
					return true;
				}
				const result = Reflect.deleteProperty(target, prop);
				if (result) {
					this.markDirty();
				}
				return result;
			},
		});

		Data.proxyMap.set(data, proxy);
		return proxy;
	}

	private async doRead() {
		if (await isFileExist(this.tmpPath)) {
			try {
				// 临时文件写入完成但 rename 尚未执行时，临时文件才是最新的完整快照。
				JSON.parse(await fs.readFile(this.tmpPath, 'utf-8'));
			} catch {
				// 损坏的临时文件不能覆盖正式配置；删除后继续读取已有文件或创建默认值。
				await fs.unlink(this.tmpPath);
			}
			if (await isFileExist(this.tmpPath)) {
				// rename 在同一目录内完成替换，避免直接写正式文件时进程中断导致半截 JSON。
				await fs.rename(this.tmpPath, this.configPath);
			}
		}
		if (!(await isFileExist(this.configPath))) {
			// 首次使用或无法恢复旧数据时，写入调用方给出的默认配置。
			await fs.writeFile(this.configPath, JSON.stringify(this.defaultContent), 'utf-8');
		}
		return this.proxy<T>(JSON.parse(await fs.readFile(this.configPath, 'utf-8')) as T);
	}

	public read() {
		return this.data;
	}

	private saveTimeout?: NodeJS.Timeout;
	// 实例已被 Data.discard() 丢弃：后续迟到写入一律空转。
	private disposed = false;
	// 同一 Data 实例内一次只允许一个实际写盘任务执行。
	private isSaveWorking = false;
	// 脏标记用于跳过没有修改的数据扫描所触发的 save()。
	private isDirty = false;
	// revision 是内存版本，savedRevision 是最后确认落盘的版本。
	private revision = 0;
	private savedRevision = 0;
	// 正在写盘任务捕获的版本；flush() 用它判断在途写盘结束后是否需要立刻补写一轮。
	private activeSaveRevision = 0;
	// 在途写盘期间收到 flush 请求且存在更新版本：完成后立即续写，不再等防抖窗口。
	private flushPending = false;
	private saveWaiters: Array<{
		revision: number;
		resolve: () => void;
		reject: (error: unknown) => void;
	}> = [];

	private markDirty() {
		if (this.disposed) {
			return;
		}
		this.isDirty = true;
		this.revision++;
		// 每次修改重置定时器，将短时间内的连续更新合并为一次写盘。
		this.scheduleSave();
	}

	private scheduleSave() {
		if (this.saveTimeout) {
			clearTimeout(this.saveTimeout);
		}
		this.saveTimeout = setTimeout(() => {
			this.saveTimeout = void 0;
			void this.doSave();
		}, Data.delayTime);
	}

	private settleSaveWaiters(revision: number, error?: unknown) {
		const pendingWaiters: typeof this.saveWaiters = [];
		for (const waiter of this.saveWaiters) {
			// 更晚版本的调用者必须等待下一次写盘，不能随当前快照提前完成。
			if (waiter.revision > revision) {
				pendingWaiters.push(waiter);
			} else if (error) {
				waiter.reject(error);
			} else {
				waiter.resolve();
			}
		}
		this.saveWaiters = pendingWaiters;
	}

	private async doSave() {
		if (this.disposed || this.isSaveWorking || this.savedRevision >= this.revision) {
			// 已有任务在写入或当前版本已落盘时，无需重复启动写盘。
			return;
		}

		this.isSaveWorking = true;
		const revision = this.revision;
		this.activeSaveRevision = revision;
		let didSave = false;
		try {
			// 先写临时文件，再替换正式文件，保证正式文件始终是完整 JSON。
			await fs.writeFile(this.tmpPath, JSON.stringify(await this.data), 'utf-8');
			await fs.rename(this.tmpPath, this.configPath);
			this.savedRevision = revision;
			this.isDirty = this.savedRevision < this.revision;
			didSave = true;
			this.settleSaveWaiters(revision);
		} catch (error) {
			// 等待者会被 reject；扫描 / 规范化这类后台写没有等待者，错误必须有落点，
			// 否则磁盘满或权限变化会表现为「保存成功」——用户下次打开才发现改动没落盘。
			process.stderr.write(`Failed to save ${this.configPath}: ${String(error)}\n`);
			// 仅拒绝本次快照已经覆盖的版本；写入期间的新修改仍可在后续任务中保存。
			this.settleSaveWaiters(revision, error);
		} finally {
			this.isSaveWorking = false;
		}

		// 成功写入或写入期间出现了新版本时，继续处理尚未落盘的数据。
		if (this.savedRevision < this.revision) {
			if (this.flushPending) {
				// 交互写请求正在等更新版本落盘：在途写盘结束后立刻续写，跳过防抖窗口。
				this.flushPending = false;
				if (this.saveTimeout) {
					clearTimeout(this.saveTimeout);
					this.saveTimeout = void 0;
				}
				void this.doSave();
			} else if ((didSave || this.revision > revision) && !this.saveTimeout) {
				this.scheduleSave();
			}
		} else {
			// 当前版本已全部落盘，清掉不再需要的 flush 标记。
			this.flushPending = false;
		}
	}

	/**
	 * 请求将当前内存版本写入磁盘。
	 * - `save()` 返回的 Promise 会在调用时对应版本完成持久化后 resolve。
	 * - `save(false)` 用于无等待的强制保存。
	 */
	public save(needPromise = true) {
		if (!needPromise) {
			this.markDirty();
			return;
		}

		if (!this.isDirty && !this.isSaveWorking && !this.saveTimeout) {
			return Promise.resolve();
		}
		const revision = this.revision;
		const promise = new Promise<void>((resolve, reject) => {
			this.saveWaiters.push({ revision, resolve, reject });
		});
		// 写入失败后的重试由下一次显式 save 驱动，避免后台无限重试；此处保证队列会重新启动。
		if (!this.isSaveWorking && !this.saveTimeout) {
			this.scheduleSave();
		}
		return promise;
	}

	/**
	 * 请求立即落盘当前版本并等待对应 revision 持久化完成。
	 *
	 * 与 `save()` 的区别：不等 `dataFileSaveDelay` 防抖窗口，取消当前防抖定时器并立刻
	 * 开始写盘；若已有写盘在途，则等它结束后立即续写更新版本，不再等下一个防抖窗口。
	 * 交互写接口在响应前调用本方法，避免每次成功响应都固定等待防抖延迟；
	 * 扫描/规范化内部的批量等待继续用 `save()` 保持合并写盘，避免逐季触发整库重写。
	 */
	public flush() {
		if (this.disposed) {
			return Promise.resolve();
		}
		if (!this.isDirty && !this.isSaveWorking && !this.saveTimeout) {
			return Promise.resolve();
		}
		if (!this.isSaveWorking && this.savedRevision >= this.revision) {
			// 没有未落盘版本，只需清理多余的防抖定时器。
			if (this.saveTimeout) {
				clearTimeout(this.saveTimeout);
				this.saveTimeout = void 0;
			}
			return Promise.resolve();
		}
		const revision = this.revision;
		const promise = new Promise<void>((resolve, reject) => {
			this.saveWaiters.push({ revision, resolve, reject });
		});
		if (this.saveTimeout) {
			clearTimeout(this.saveTimeout);
			this.saveTimeout = void 0;
		}
		if (this.isSaveWorking) {
			// 在途写盘覆盖到当前版本时等它即可；版本更新时由 doSave 完成后立刻续写。
			if (this.revision > this.activeSaveRevision) {
				this.flushPending = true;
			}
		} else {
			void this.doSave();
		}
		return promise;
	}
}
