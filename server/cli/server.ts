import Koa from 'koa';
import body from 'koa-body';
import Decorator from 'koa-use-decorator-router';
import { createPromise } from '@wang-yige/utils';
import config from '~shared/config-parser';
import { runtimePath } from '~shared/runtime';
import { createAppServer, describeListenError, type AppServer } from './listen';
import { createShutdownHandler } from './shutdown';

// @ts-expect-error
globalThis.__APP_CONFIG__ = config;

const [{ response }, { error }, { closeLogger, createLogger, logger, requestLog }, { csrf }, { cors }] =
	await Promise.all([
		import('~server/middlewares/response'),
		import('~server/middlewares/error'),
		import('~server/middlewares/logger'),
		import('~server/src/security/csrf'),
		import('~server/middlewares/cors'),
	]);

const SERVER = __APP_CONFIG__.server;
const serverPort = SERVER.port;
const dir = runtimePath(import.meta.url, '../controller');
let instance: { start: () => Promise<void>; stop: () => Promise<void>; restart: () => Promise<void> } | null = null;

export default function getInstance() {
	if (instance) {
		return instance;
	}

	const app = new Koa();
	const decorator = new Decorator(dir);
	let lastServer: AppServer | null = null;

	app.use(requestLog())
		.use(error())
		.use(body())
		.use(response())
		// CORS 在 CSRF 之前：被拒绝的响应也要带上来源头，浏览器才能读到 403 的原因
		.use(cors())
		// CSRF 必须在路由之前：拒绝要发生在进入 controller 与数据层之前
		.use(csrf())
		.use(decorator.middleware())
		.use(decorator.allowedMethods());

	createShutdownHandler(() => lastServer, {
		onBefore: async (signal) => {
			const shutdownLogger = createLogger({ component: 'app', source: 'shutdown' });
			shutdownLogger.info({ signal }, 'App server shutdown started');
		},
		onAfter: async () => {
			try {
				await closeLogger();
			} catch (error) {
				process.stderr.write(`Failed to close logs: ${String(error)}\n`);
				process.exitCode = 1;
			} finally {
				process.exit();
			}
		},
	});

	async function start() {
		if (lastServer) {
			throw new Error('Server is already running');
		}

		const { promise, resolve, reject } = createPromise<void>();
		const server = await createAppServer(app, SERVER.protocol);
		lastServer = server;

		server.once('error', (err) => {
			if (lastServer === server) {
				lastServer = null;
			}
			logger.error({ component: 'app', source: 'startup', error: err }, 'Server error');
			reject(describeListenError(err, serverPort, 'server'));
		});

		server.listen(serverPort, '0.0.0.0', () => {
			logger.info(
				{ component: 'app', source: 'startup', port: serverPort, protocol: SERVER.protocol },
				'Server is listening',
			);
			resolve();
		});

		return promise;
	}

	function stop() {
		const { promise, resolve, reject } = createPromise<void>();
		const server = lastServer;
		if (server) {
			server.close((err) => {
				if (err) {
					reject(err);
					return;
				}
				lastServer = null;
				resolve();
			});
			// API 也可能存在 keep-alive 或流式连接；worker 关闭时主动释放，避免 manager 等待超时。
			server.closeIdleConnections();
			server.closeAllConnections();
		} else {
			resolve();
		}
		return promise;
	}

	async function restart() {
		await stop();
		await start();
	}

	instance = { start, stop, restart };
	return instance;
}
