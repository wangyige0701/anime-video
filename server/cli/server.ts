import Koa from 'koa';
import body from 'koa-body';
import Decorator from 'koa-use-decorator-router';
import { createPromise } from '@wang-yige/utils';
import config from '~shared/config-parser';
import { runtimePath } from '~shared/runtime';
import { createDiscoveryService, type DiscoveryService } from '~server/src/discovery/service';
import { bindSystemInfoBroadcast } from '~server/src/system/broadcast';
import { createAppServer, describeListenError, type AppServer } from './listen';
import { createShutdownHandler } from './shutdown';

// @ts-expect-error
globalThis.__APP_CONFIG__ = config;

const [
	{ response },
	{ error },
	{ noStore },
	{ closeLogger, createLogger, logger, requestLog },
	{ csrf },
	{ cors },
	{ appToken },
	{ localOnly },
	{ hostGuard },
] = await Promise.all([
	import('~server/middlewares/response'),
	import('~server/middlewares/error'),
	import('~server/middlewares/no-store'),
	import('~server/middlewares/logger'),
	import('~server/src/security/csrf'),
	import('~server/middlewares/cors'),
	import('~server/middlewares/app-token'),
	import('~server/middlewares/local-only'),
	import('~server/middlewares/host-guard'),
]);

const SERVER = __APP_CONFIG__.server;
const DISCOVERY = __APP_CONFIG__.discovery;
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
	let discovery: DiscoveryService | null = null;

	// 系统信息是「有人连了事件流才采集」的生产者，绑在进程组装处而不是控制器模块：
	// 控制器只负责路由，模块被 import 不等于服务已启动
	bindSystemInfoBroadcast();

	app.use(requestLog())
		// 实时 JSON 不缓存：配对码 5 分钟作废，缓存里的旧码会直接表现成「刚生成的码无效」
		.use(noStore())
		.use(error())
		.use(body())
		.use(response())
		// Host 校验放在最前：DNS rebinding 能让源地址与请求来源都看起来合法，
		// 只有 Host 头骗不过去。命中非法 Host 时不回 CORS 头，跨站页面读不到任何东西
		.use(hostGuard())
		// CORS 在 CSRF 之前：被拒绝的响应也要带上来源头，浏览器才能读到 403 的原因
		.use(cors())
		// 配对校验在 CSRF 之前：没配对的设备先被挡掉，不必再解释令牌为什么不合法
		.use(appToken())
		// 配过对的手机也不该改服务端凭据或触发 Bangumi 同步：这几类接口只认本机来源
		.use(localOnly())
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
				// 先落盘再关日志：数据写失败要能在日志关闭前记下来，
				// 也让「改完立刻关服务」不会丢掉防抖窗口内的最后一次修改。
				const { LibraryRoot } = await import('~server/data/library');
				await LibraryRoot.flushAll();
			} catch (error) {
				process.stderr.write(`Failed to flush libraries: ${String(error)}\n`);
				process.exitCode = 1;
			}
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

		// 库文件必须在端口监听之前加载：旧格式、两代并存、损坏都让进程起不来。
		// 若放行，第一次扫描会把旧库当成新库重建，直接覆盖掉用户备份。
		const [{ LibraryRoot }, { Common }, { dataDirOf, markHidden }] = await Promise.all([
			import('~server/data/library'),
			import('~server/data/common'),
			import('~server/src/library/paths'),
		]);
		try {
			const directories = await Common.getDirectories();
			await LibraryRoot.loadAll(directories);
			// 隐藏属性跨盘/同步工具会丢，启动无条件重设一次；失败只告警，不阻断启动。
			// 各根互不依赖，并行设置避免 5 次 attrib 子进程串行把启动拖慢。
			await Promise.all(directories.map((directory) => markHidden(dataDirOf(directory))));
		} catch (error) {
			logger.error({ component: 'app', source: 'startup', error }, 'Library load failed');
			throw error;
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
		await promise;

		// 发现在 HTTP 监听之后启动：API 还没起来时，不应该让客户端「发现」到一个连不上的服务
		if (DISCOVERY.enabled) {
			try {
				const service = createDiscoveryService({
					onError: (error) => logger.error({ component: 'app', source: 'error', error }, 'Discovery error'),
				});
				const discoveryPort = await service.start();
				discovery = service;
				logger.info(
					{ component: 'app', source: 'startup', port: discoveryPort, protocol: 'udp' },
					'Discovery is listening',
				);
			} catch (error) {
				// UDP 端口被占用属于启动失败：半启动状态下客户端会一直发现不到服务，更难排查
				await stop();
				throw error;
			}
		}
	}

	async function stop() {
		if (discovery) {
			const service = discovery;
			discovery = null;
			await service.stop();
		}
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
