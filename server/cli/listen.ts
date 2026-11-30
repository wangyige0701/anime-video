import net from 'node:net';
import type { RequestListener } from 'node:http';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import type Koa from 'koa';
import { CertificateError, loadServerCredentials } from '~server/src/cert';

/**
 * 服务端监听包装。
 *
 * Koa 的 `app.listen()` 只会走 `http`；这里按配置协议选择 `http`/`https`，让 API 与
 * Web 两个进程共用同一套证书（证书不含端口，SAN 里写的都是主机与地址）。
 */
export type AppServer = net.Server & {
	closeAllConnections: () => void;
	closeIdleConnections: () => void;
};

/** 只依赖 `callback()`，Koa 实例天然满足；测试可以传入更轻的实现 */
export interface CallbackProvider {
	callback(): RequestListener;
}

export async function createAppServer(app: Koa | CallbackProvider, protocol: string): Promise<AppServer> {
	if (protocol !== 'https') {
		return createHttpServer(app.callback()) as unknown as AppServer;
	}
	const credentials = await loadServerCredentials();
	try {
		return createHttpsServer(
			{ key: credentials.key, cert: credentials.cert },
			app.callback(),
		) as unknown as AppServer;
	} catch (error) {
		// 证书文件被手工改坏时在启动阶段就说明白，而不是等第一个请求握手失败
		throw new CertificateError(
			`证书无法用于 HTTPS：${error instanceof Error ? error.message : String(error)}。执行 \`cert status\` 检查，必要时 \`cert create --force\` 重签。`,
		);
	}
}

/**
 * 端口被占用时给出可执行的结论，而不是把 `EADDRINUSE` 原样抛给用户。
 *
 * 明确不自动换端口：换端口会让已经记住地址的客户端连到别的服务上，
 * 表现比启动失败更像「证书坏了」。
 */
export function describeListenError(error: NodeJS.ErrnoException, port: number, service: 'server' | 'web') {
	if (error.code === 'EADDRINUSE') {
		const envName = service === 'web' ? 'WEB_PORT' : 'SERVER_PORT';
		return new Error(
			[
				`${service} 端口 ${port} 已被占用，服务未启动。`,
				'如果已有实例在运行，先执行 `pnpm server cli stop`；否则在 config.yaml 里修改端口',
				`（开发态可用 ${envName} 环境变量临时覆盖）。`,
			].join('\n'),
		);
	}
	return error;
}
