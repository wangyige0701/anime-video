import os from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isLocalOnlyRequest, isLocalRequest, localOnly, requireLocalOrAdmin } from '~server/middlewares/local-only';

/** 反向代理矩阵用的配置开关；用例结束后必须还原，避免污染其它用例 */
const serverConfig = __APP_CONFIG__.server as { trustProxy: boolean; allowedProxyHosts: string[] };
const serverConfigBackup = {
	trustProxy: serverConfig.trustProxy,
	allowedProxyHosts: serverConfig.allowedProxyHosts,
};

afterEach(() => {
	serverConfig.trustProxy = serverConfigBackup.trustProxy;
	serverConfig.allowedProxyHosts = serverConfigBackup.allowedProxyHosts;
});

/**
 * 本机专属接口。
 *
 * 手机端收掉入口只是「看不见」，这条中间件负责「做不到」：配对后的手机拿到 token
 * 后仍然可以直连接口，凭据读写与 Bangumi 同步必须只认本机来源。
 */
function createContext(options: { method?: string; path?: string; address?: string; scope?: 'read' | 'admin' }) {
	return {
		method: options.method ?? 'GET',
		path: options.path ?? '/data/settings',
		request: { socket: { remoteAddress: options.address ?? '127.0.0.1' } },
		// `appToken()` 校验通过后会写这个字段，管理码配对的设备靠它放行
		state: { pairingScope: options.scope },
	};
}

async function run(options: Parameters<typeof createContext>[0]) {
	const next = vi.fn(async () => void 0);
	const ctx = createContext(options);
	await localOnly()(ctx as never, next);
	return next;
}

/** 与 `run()` 同一套 ctx 构造，只是直接走声明式装饰器的判定 */
async function runDecorator(options: Parameters<typeof createContext>[0]) {
	const next = vi.fn(async () => void 0);
	await requireLocalOrAdmin(createContext(options) as never, next);
	return next;
}

/** 取一个真实的网卡 IPv4，用来验证「本机用内网 IP 打开」的情况 */
function lanAddress() {
	for (const entries of Object.values(os.networkInterfaces())) {
		for (const entry of entries ?? []) {
			if (entry.family === 'IPv4' && !entry.internal) {
				return entry.address;
			}
		}
	}
	return null;
}

describe('本机专属接口规则', () => {
	it('写设置、读设置、连通性探测、Bangumi 三段式都在范围内', () => {
		expect(isLocalOnlyRequest('PUT', '/data/settings')).toBe(true);
		// 读取设置不在规则表里：它由控制器方法上的 `@AdminOnly()` 声明（见下方装饰器用例）
		expect(isLocalOnlyRequest('GET', '/data/settings')).toBe(false);
		expect(isLocalOnlyRequest('POST', '/data/settings/ai/probe')).toBe(true);
		expect(isLocalOnlyRequest('POST', '/data/settings/bangumi/probe')).toBe(true);
		expect(isLocalOnlyRequest('POST', '/data/series/123/bangumi/match')).toBe(true);
		expect(isLocalOnlyRequest('POST', '/data/series/123/bangumi/preview')).toBe(true);
		expect(isLocalOnlyRequest('POST', '/data/series/123/bangumi/apply')).toBe(true);
	});

	it('换源也纳管：上传换源走会话，用季内文件换源是另一种入口，同样只能本机操作', () => {
		// 两者都会 rename 文件、把旧片源移进回收目录，属于同一档破坏性写操作
		expect(isLocalOnlyRequest('POST', '/data/season/1/episodes/abc/replace-local')).toBe(true);
		expect(isLocalOnlyRequest('POST', '/data/upload/sessions')).toBe(true);
		// 读集列表不受影响：手机仍要能浏览片库
		expect(isLocalOnlyRequest('GET', '/data/episodes/1')).toBe(false);
	});

	it('上传链路整体纳管：会话、分片、完成、放弃与图片入库都在写操作里', () => {
		expect(isLocalOnlyRequest('POST', '/data/upload/sessions')).toBe(true);
		expect(isLocalOnlyRequest('PUT', '/data/upload/sessions/abc/chunks/0')).toBe(true);
		expect(isLocalOnlyRequest('POST', '/data/upload/sessions/abc/complete')).toBe(true);
		expect(isLocalOnlyRequest('DELETE', '/data/upload/sessions/abc')).toBe(true);
		expect(isLocalOnlyRequest('POST', '/data/series/1/images/upload')).toBe(true);
		// 会话状态是只读、无副作用的续传查询：同一台设备要能读回自己的进度
		expect(isLocalOnlyRequest('GET', '/data/upload/sessions/abc')).toBe(false);
	});

	it('片库读操作不受限，写操作一律纳入', () => {
		expect(isLocalOnlyRequest('GET', '/data/series')).toBe(false);
		expect(isLocalOnlyRequest('GET', '/data/series/123')).toBe(false);
		expect(isLocalOnlyRequest('PUT', '/data/series/123/title')).toBe(true);
		expect(isLocalOnlyRequest('PUT', '/data/series/123/description')).toBe(true);
		expect(isLocalOnlyRequest('PUT', '/data/episode/1/sort')).toBe(true);
		expect(isLocalOnlyRequest('DELETE', '/data/series/123/status')).toBe(true);
		expect(isLocalOnlyRequest('POST', '/data/series/refresh')).toBe(true);
		expect(isLocalOnlyRequest('PUT', '/data/directories')).toBe(true);
		// 方法不符不算命中：GET 不可能触发探测
		expect(isLocalOnlyRequest('GET', '/data/settings/ai/probe')).toBe(false);
	});
});

describe('本机来源判定', () => {
	it('回环地址算本机', () => {
		for (const address of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) {
			expect(isLocalRequest(createContext({ address }) as never)).toBe(true);
		}
	});

	it('局域网来源不算本机', () => {
		expect(isLocalRequest(createContext({ address: '192.168.1.20' }) as never)).toBe(false);
	});

	it('本机用自己的网卡 IP 访问仍算本机', () => {
		const address = lanAddress();
		if (!address) {
			return;
		}
		expect(isLocalRequest(createContext({ address }) as never)).toBe(true);
	});
});

describe('拦截行为', () => {
	it('本机改设置放行', async () => {
		expect(await run({ method: 'PUT', path: '/data/settings' })).toHaveBeenCalledTimes(1);
	});

	it('手机改设置被拒', async () => {
		await expect(run({ method: 'PUT', path: '/data/settings', address: '192.168.1.20' })).rejects.toMatchObject({
			code: 403,
		});
	});

	it('手机触发 Bangumi 同步被拒', async () => {
		await expect(
			run({ method: 'POST', path: '/data/series/123/bangumi/apply', address: '192.168.1.20' }),
		).rejects.toMatchObject({ code: 403 });
	});

	it('手机读设置被拒：回显的就是那两组配置', async () => {
		// 不是规则表拦的，是 `SettingsController.getSettings` 上的 `@AdminOnly()`
		await expect(
			runDecorator({ method: 'GET', path: '/data/settings', address: '192.168.1.20' }),
		).rejects.toMatchObject({ code: 403 });
	});

	it('手机只能读片库，任何写操作都被拒', async () => {
		expect(await run({ method: 'GET', path: '/data/series', address: '192.168.1.20' })).toHaveBeenCalledTimes(1);
		expect(await run({ method: 'GET', path: '/data/series/123', address: '192.168.1.20' })).toHaveBeenCalledTimes(
			1,
		);
		await expect(
			run({ method: 'PUT', path: '/data/series/123/title', address: '192.168.1.20' }),
		).rejects.toMatchObject({ code: 403 });
		await expect(
			run({ method: 'POST', path: '/data/series/refresh', address: '192.168.1.20' }),
		).rejects.toMatchObject({ code: 403 });
		await expect(run({ method: 'PUT', path: '/data/directories', address: '192.168.1.20' })).rejects.toMatchObject({
			code: 403,
		});
	});

	it('手机长按不了上传：写片库与上传分片都被拒', async () => {
		await expect(
			run({ method: 'POST', path: '/data/upload/sessions', address: '192.168.1.20' }),
		).rejects.toMatchObject({ code: 403 });
		await expect(
			run({ method: 'PUT', path: '/data/upload/sessions/abc/chunks/0', address: '192.168.1.20' }),
		).rejects.toMatchObject({ code: 403 });
		await expect(
			run({ method: 'POST', path: '/data/upload/sessions/abc/complete', address: '192.168.1.20' }),
		).rejects.toMatchObject({ code: 403 });
	});

	it('管理码配对的局域网设备可以写：NAS 场景下的管理入口', async () => {
		const address = '192.168.1.20';
		expect(
			await run({ method: 'PUT', path: '/data/series/123/title', address, scope: 'admin' }),
		).toHaveBeenCalledTimes(1);
		expect(await run({ method: 'PUT', path: '/data/settings', address, scope: 'admin' })).toHaveBeenCalledTimes(1);
		// 只读 token 依旧被拒：权限来自配对码，不能靠请求本身声明
		await expect(run({ method: 'PUT', path: '/data/settings', address, scope: 'read' })).rejects.toMatchObject({
			code: 403,
		});
	});
});

describe('反向代理矩阵（trustProxy）', () => {
	it('开启后回环不再免鉴权：写操作必须 admin', async () => {
		serverConfig.trustProxy = true;

		expect(isLocalRequest(createContext({ address: '127.0.0.1' }) as never)).toBe(false);
		await expect(run({ method: 'PUT', path: '/data/settings' })).rejects.toMatchObject({
			code: 403,
			message: expect.stringContaining('反向代理'),
		});
		// 本机网卡地址同样不再算本机
		await expect(
			run({ method: 'PUT', path: '/data/series/123/title', address: '192.168.1.20' }),
		).rejects.toMatchObject({ code: 403 });

		// admin 设备放行；只读设备仍然拒绝
		expect(await run({ method: 'PUT', path: '/data/settings', scope: 'admin' })).toHaveBeenCalledTimes(1);
		await expect(run({ method: 'PUT', path: '/data/settings', scope: 'read' })).rejects.toMatchObject({
			code: 403,
		});
	});

	it('开启后读接口仍放行', async () => {
		serverConfig.trustProxy = true;
		expect(await run({ method: 'GET', path: '/data/series' })).toHaveBeenCalledTimes(1);
		expect(await run({ method: 'GET', path: '/data/series/123' })).toHaveBeenCalledTimes(1);
	});

	it('关闭时维持原行为：回环免鉴权', async () => {
		serverConfig.trustProxy = false;
		expect(await run({ method: 'PUT', path: '/data/settings' })).toHaveBeenCalledTimes(1);
	});
});

/**
 * 声明式授权（`@AdminOnly()`）复用同一道判定。
 *
 * 关键在于它**不看路径**：规则表按路径匹配，新加的接口漏写就没人管；装饰器挂在方法上，
 * 请求路径长什么样都要先过这里。这组用例锁住「路径不认识也照样拦」。
 */
describe('requireLocalOrAdmin（@AdminOnly 的判定）', () => {
	it('路径不在规则表里也不影响：只读设备照样被拒', async () => {
		// 规则表只认识 `/data` 下的写操作；这条 GET 不在表里
		expect(isLocalOnlyRequest('GET', '/data/images/unused')).toBe(false);
		await expect(
			runDecorator({ method: 'GET', path: '/data/images/unused', address: '192.168.1.20', scope: 'read' }),
		).rejects.toMatchObject({ code: 403, message: expect.stringContaining('管理码') });
	});

	it('本机放行、管理码设备放行', async () => {
		expect(await runDecorator({ method: 'GET', path: '/data/images/unused' })).toHaveBeenCalledTimes(1);
		expect(
			await runDecorator({
				method: 'POST',
				path: '/data/images/unused/prune',
				address: '192.168.1.20',
				scope: 'admin',
			}),
		).toHaveBeenCalledTimes(1);
	});
});
