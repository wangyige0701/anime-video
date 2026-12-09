import { Common } from './common';

/**
 * 服务端属性转为 Promise 类型。
 *
 * 领域类的属性都是异步派生的，调用方需要 `await` 后取值；该类型用于约束子类结构，
 * 让 `Series`、`Season`、`Episode` 在编译期保证每个字段都以 Promise 暴露。
 * 它只描述服务端实现，前端不应引用，因此与 `Entity` 放在同一文件。
 */
export type ServerToPromise<T extends object> = {
	[K in keyof T]: Promise<T[K]>;
};

/**
 * 字段映射表：把配置中的原始值转换为对外值。
 *
 * 只有需要变换的字段才需要声明，未声明的字段直接返回配置值。
 *
 * 允许返回 Promise：派生可能需要读**别的实体**的配置（例如系列的主季可能落在合并成员的季上），
 * 这种派生是异步的。`field()` 的 `.then` 会自动拍平，字段缓存与 getter 契约都不变。
 */
export type FieldReaders<S, V> = { [K in keyof V]?: (store: S) => V[K] | Promise<V[K]> };

/**
 * 领域对象字段基类。
 *
 * 每个可编辑字段原先需要「声明 `_x`、写 getter、写 `registerX()`、在 `getValue()` 与
 * `resolveXConfig()` 里各写一次」，新增字段要改 6 处以上。这里把「按需从配置派生字段值」
 * 收敛成一次 `field()` 调用：首次读取时基于配置生成 Promise 并缓存，写入或刷新后按字段失效。
 *
 * 对外契约保持不变：字段仍以 Promise getter 暴露，子类继续用
 * `implements ServerToPromise<...>` 约束自身结构。
 *
 * @typeParam S 配置文件中的原始数据结构
 * @typeParam V 对外（接口 DTO）数据结构，不含子级集合
 */
export abstract class Entity<S extends { id: string }, V extends object> extends Common {
	/** 已解析的配置对象；子类必须在构造函数中赋值，再由 `initialize()` 完成 resolve */
	protected store!: Promise<S>;

	/**
	 * 需要从配置派生出对外值的字段。
	 *
	 * 必须声明为类的字段而不是传给单次 `field()` 调用：`getValue()` 通过 `collect()`
	 * 统一取值，映射只存在于 getter 里时 DTO 会拿到未排序、未拼接路径的原始配置值。
	 * 图片、季/集绝对路径都属于这一类。
	 */
	protected abstract readonly readers: FieldReaders<S, V>;

	/** 字段派生缓存，key 为配置字段名；写入或配置被原地改写后按 key 失效 */
	private fields = new Map<string, Promise<unknown>>();

	/**
	 * 读取字段的对外值，映射来自子类的 `readers`。
	 *
	 * `key` 只约束在对外 DTO 的字段里：像 `Series.path`、`Season.seriesId` 这类
	 * **只存在于 DTO、不落盘**的字段没有配置值，只有 reader，不能要求它也出现在 `S` 上。
	 */
	protected field<K extends keyof V>(key: K): Promise<V[K]> {
		const cached = this.fields.get(key as string) as Promise<V[K]> | undefined;
		if (cached) {
			return cached;
		}
		const read = this.readers[key] as ((store: S) => V[K]) | undefined;
		const value = this.store.then((store) => {
			if (read) {
				return read(store);
			}
			return (store as Record<PropertyKey, unknown>)[key as PropertyKey] as V[K];
		});
		this.fields.set(key as string, value);
		return value;
	}

	/** 覆盖字段值并让该字段缓存失效，下次读取时重新从配置派生 */
	protected async write<K extends keyof S & keyof V>(key: K, value: S[K]) {
		const store = await this.store;
		store[key] = value;
		this.fields.delete(key as string);
	}

	/** 原地修改字段（如数组 push），保留配置对象引用并让字段缓存失效 */
	protected async mutate<K extends keyof S & keyof V>(key: K, updater: (value: S[K]) => void) {
		const store = await this.store;
		updater(store[key]);
		this.fields.delete(key as string);
	}

	/**
	 * 只丢弃单个字段的缓存。
	 *
	 * 用于「派生值依赖子级配置」的场景：季写了资料，父系列的投影字段必须失效，
	 * 但父系列不能整块 `invalidate()`——那会连季关系一起重建，代价大且可能递归。
	 */
	protected invalidateField<K extends keyof V>(key: K) {
		this.fields.delete(key as string);
	}

	/** 丢弃全部字段缓存，用于配置被原地改写后的重新派生 */
	protected invalidate() {
		this.fields.clear();
	}

	/** 批量读取字段组装 DTO，键顺序与传入顺序一致 */
	protected async collect<K extends keyof V>(keys: readonly K[]): Promise<Pick<V, K>> {
		const values = await Promise.all(keys.map((key) => this.field(key)));
		return Object.fromEntries(keys.map((key, index) => [key, values[index]])) as Pick<V, K>;
	}
}
