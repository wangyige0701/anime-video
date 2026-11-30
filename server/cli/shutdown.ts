import { Fn } from '@wang-yige/utils';

/**
 * 关闭时需要的最小表面：`http` 与 `https` 的 Server 都满足，
 * 因此关闭逻辑不必区分协议。
 */
export interface ShutdownServer {
	close(callback: (error?: Error) => void): void;
	closeAllConnections(): void;
}

export function createShutdownHandler(
	getServer: () => ShutdownServer | null,
	options: { onBefore: Fn<[signal: NodeJS.Signals], any>; onAfter: Fn<[], any> },
) {
	let shuttingDown = false;
	async function shutdown(signal: NodeJS.Signals) {
		if (shuttingDown) {
			return;
		}
		shuttingDown = true;

		await options.onBefore(signal);

		const server = getServer();
		if (server) {
			await Promise.race([
				new Promise<void>((resolve) => server.close(() => resolve())),
				new Promise<void>((resolve) => setTimeout(resolve, 10_000)),
			]);
			server.closeAllConnections();
		}

		await options.onAfter();
	}

	process.once('SIGTERM', () => void shutdown('SIGTERM'));
	process.once('SIGINT', () => void shutdown('SIGINT'));
}
