/**
 * 浏览器侧的事件总线。
 *
 * 整个应用只用**一条** `EventSource` 连接 `/data/events`，按事件名分发给各自订阅者：
 * 系统信息、匹配进度、以后任何单向通知都走这一条，不要每个功能各开一条 SSE。
 *
 * 约定：
 * - 订阅按需建立连接，最后一个订阅者离开就关闭，避免后台空连；
 * - 连接断开后由浏览器自动重连（EventSource 内置），这里不改写重连策略；
 * - 单个订阅者抛错不影响其它订阅者；
 * - 载荷解析失败直接丢弃——广播是状态通知，坏一帧不该打断整条连接。
 */
import type { EventName } from '~shared/events';
import { SERVER_URL, ServerRoot } from '~shared/server-route-config';

type Handler = (data: unknown) => void;

const handlers = new Map<string, Set<Handler>>();
/** 已经绑定过监听的事件名：EventSource 关闭后再打开需要重新绑 */
const boundTypes = new Set<string>();
let source: EventSource | null = null;

function dispatch(type: string, raw: string) {
	let payload: unknown;
	try {
		payload = JSON.parse(raw);
	} catch {
		return;
	}
	for (const handler of handlers.get(type) ?? []) {
		try {
			handler(payload);
		} catch {
			// 订阅者自己的错误不扩散到其它订阅者
		}
	}
}

function ensureSource() {
	if (source) {
		return source;
	}
	source = new EventSource(`${SERVER_URL}${ServerRoot.DATA}/events`);
	boundTypes.clear();
	return source;
}

function closeIfIdle() {
	if (handlers.size || !source) {
		return;
	}
	source.close();
	source = null;
	boundTypes.clear();
}

/** 订阅一种事件；返回取消订阅函数 */
export function subscribe<T = unknown>(type: EventName, handler: (data: T) => void): () => void {
	let set = handlers.get(type);
	if (!set) {
		set = new Set();
		handlers.set(type, set);
	}
	const wrapped = handler as Handler;
	set.add(wrapped);

	const connection = ensureSource();
	if (!boundTypes.has(type)) {
		connection.addEventListener(type, (event) => {
			dispatch(type, (event as MessageEvent<string>).data);
		});
		boundTypes.add(type);
	}

	return () => {
		if (!set.has(wrapped)) {
			return;
		}
		set.delete(wrapped);
		if (!set.size) {
			handlers.delete(type);
		}
		closeIfIdle();
	};
}
