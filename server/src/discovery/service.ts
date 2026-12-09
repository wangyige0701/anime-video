import { isUndefined } from '@wang-yige/utils';
import dgram from 'node:dgram';
import type { RemoteInfo } from 'node:dgram';
import { buildAnnouncement } from './identity';
import { encodeAnnouncement, isDiscoveryProbe } from './protocol';

/**
 * 局域网发现服务。
 *
 * 不是独立进程：只是 API 进程里的一个 UDP socket，跟着 `start()`/`stop()` 走。
 * 语义上也应当如此——API 停了就该「发现不到」，而不是让客户端连一个已经关掉的服务。
 *
 * 只应答来源地址、且同一来源有最小间隔：UDP 没有握手，能被任意触发又放大流量的服务
 * 就是同网段现成的反射器。
 */

/** 同一来源的最小应答间隔 */
const REPLY_INTERVAL_MS = 1000;
/** 记录来源数上限，超出时清理过期项 */
const MAX_SOURCES = 256;

export interface DiscoveryService {
	/** 返回实际监听的端口 */
	start(): Promise<number>;
	stop(): Promise<void>;
}

export interface DiscoveryServiceOptions {
	/** 覆盖配置里的端口，测试用 */
	port?: number;
	/** 覆盖「是否需要配对」的声明，测试与关闭配对校验时使用 */
	pairRequired?: boolean;
	/** 覆盖同一来源的应答间隔，测试用 */
	replyIntervalMs?: number;
	onError?: (error: Error) => void;
}

export function createDiscoveryService(options: DiscoveryServiceOptions = {}): DiscoveryService {
	let socket: dgram.Socket | null = null;
	const lastReplyAt = new Map<string, number>();

	const replyIntervalMs = options.replyIntervalMs ?? REPLY_INTERVAL_MS;

	async function start() {
		if (socket) {
			throw new Error('Discovery service is already running');
		}
		const config = __APP_CONFIG__;
		let port = options.port ?? config.discovery.port;
		const announcement = encodeAnnouncement(
			await buildAnnouncement({ pairRequired: options.pairRequired ?? config.pairing.enabled }),
		);

		const udp = dgram.createSocket('udp4');
		await new Promise<void>((resolve, reject) => {
			const onError = (error: NodeJS.ErrnoException) => {
				udp.close();
				reject(describeBindError(error, port));
			};
			udp.once('error', onError);
			udp.bind(port, '0.0.0.0', () => {
				udp.off('error', onError);
				// 端口传 0 时由系统分配，回读真实端口，调用方（含测试）才知道往哪发
				const address = udp.address();
				if (typeof address === 'object') {
					port = address.port;
				}
				resolve();
			});
		});

		udp.on('message', (message: Buffer, remote: RemoteInfo) => {
			if (!isDiscoveryProbe(message) || !allowReply(lastReplyAt, remote.address, replyIntervalMs)) {
				return;
			}
			// 只发给来源地址，绝不做广播应答
			udp.send(announcement, remote.port, remote.address, () => void 0);
		});
		udp.on('error', (error) => {
			options.onError?.(error);
		});

		socket = udp;
		return port;
	}

	async function stop() {
		const udp = socket;
		socket = null;
		lastReplyAt.clear();
		if (!udp) {
			return;
		}
		await new Promise<void>((resolve) => {
			try {
				udp.close(() => resolve());
			} catch {
				// 已经关闭或从未成功 bind 时直接视为关闭完成
				resolve();
			}
		});
	}

	return { start, stop };
}

function allowReply(lastReplyAt: Map<string, number>, address: string, intervalMs: number) {
	const now = Date.now();
	const last = lastReplyAt.get(address);
	if (!isUndefined(last) && now - last < intervalMs) {
		return false;
	}
	if (lastReplyAt.size >= MAX_SOURCES) {
		for (const [source, at] of lastReplyAt) {
			if (now - at > intervalMs * 60) {
				lastReplyAt.delete(source);
			}
		}
	}
	lastReplyAt.set(address, now);
	return true;
}

function describeBindError(error: NodeJS.ErrnoException, port: number) {
	if (error.code === 'EADDRINUSE') {
		return new Error(
			[
				`发现端口 ${port}/udp 已被占用，服务未启动。`,
				'可以关闭发现（config.yaml 的 `discovery.enabled=false`），或修改 `discovery.port` 后重启。',
			].join('\n'),
		);
	}
	return error;
}
