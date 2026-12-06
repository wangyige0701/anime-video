/**
 * 全局事件总线。
 *
 * 一条 SSE 连接要承载多种单向通知（系统信息、匹配进度、以后还有别的），总线负责
 * 「按类型分发 + 记住每种类型最近一次」：
 *
 * - 订阅按类型隔离，连接层只订阅 `EVENT_TYPES` 里列出的类型；
 * - `latestOf()` 让新连接一上来就能拿到当前状态，不必等下一次采样；
 * - `onCount()` 暴露某类型的订阅数变化，供「有人订阅才开始采集、没人就停」的生产者使用。
 *
 * 不做队列、不重放历史：这是状态广播不是消息流，丢一帧下一次就补上了。
 * 单个订阅者抛错只影响它自己，不能让一条坏连接打断整个广播。
 */

export type BusListener = (data: unknown) => void;

type CountHandler = (count: number) => void;

class EventBus {
	private readonly listeners = new Map<string, Set<BusListener>>();
	private readonly countHandlers = new Map<string, Set<CountHandler>>();
	private readonly latest = new Map<string, unknown>();

	/** 订阅一种事件；返回取消订阅函数（可重复调用） */
	on(type: string, listener: BusListener): () => void {
		let set = this.listeners.get(type);
		if (!set) {
			set = new Set();
			this.listeners.set(type, set);
		}
		set.add(listener);
		this.notifyCount(type);
		return () => {
			if (!set.has(listener)) {
				return;
			}
			set.delete(listener);
			this.notifyCount(type);
		};
	}

	/** 订阅「某类型订阅者数量变化」；注册时立即回调一次当前数量 */
	onCount(type: string, handler: CountHandler): () => void {
		let set = this.countHandlers.get(type);
		if (!set) {
			set = new Set();
			this.countHandlers.set(type, set);
		}
		set.add(handler);
		handler(this.subscriberCount(type));
		return () => {
			set.delete(handler);
		};
	}

	/** 广播一次；同时记为「该类型最近一次数据」，供新连接补发 */
	emit(type: string, data: unknown) {
		this.latest.set(type, data);
		for (const listener of this.listeners.get(type) ?? []) {
			try {
				listener(data);
			} catch {
				// 单个订阅者写失败（多半是连接已断）不影响其它订阅者
			}
		}
	}

	/** 该类型最近一次数据；从未发送过时是 undefined */
	latestOf(type: string) {
		return this.latest.get(type);
	}

	subscriberCount(type: string) {
		return this.listeners.get(type)?.size ?? 0;
	}

	/** 清空所有订阅与缓存数据：只给测试用 */
	reset() {
		this.listeners.clear();
		this.countHandlers.clear();
		this.latest.clear();
	}

	private notifyCount(type: string) {
		const count = this.subscriberCount(type);
		for (const handler of this.countHandlers.get(type) ?? []) {
			try {
				handler(count);
			} catch {
				// 计数回调只用于启停生产者，失败不该影响订阅本身
			}
		}
	}
}

export const eventBus = new EventBus();
