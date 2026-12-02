import { networkInterfaces } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hostGuard } from '~server/middlewares/host-guard';
import { hostNameOf, isAllowedHost, localHostnames, resetLocalHostnames } from '~server/src/security/local-host';

afterEach(() => {
	resetLocalHostnames();
	vi.restoreAllMocks();
});

function createContext(host: string) {
	return {
		status: 404,
		type: '',
		body: null as unknown,
		request: { socket: { remoteAddress: '127.0.0.1' } },
		get(name: string) {
			return name.toLowerCase() === 'host' ? host : '';
		},
	};
}

async function run(host: string) {
	const next = vi.fn(async () => void 0);
	const ctx = createContext(host);
	await hostGuard()(ctx as never, next);
	return { next, ctx };
}

describe('Host 头解析', () => {
	it('去掉端口与 IPv6 方括号', () => {
		expect(hostNameOf('localhost:47824')).toBe('localhost');
		expect(hostNameOf('[::1]:47824')).toBe('::1');
		expect(hostNameOf('192.168.1.10:3020')).toBe('192.168.1.10');
		expect(hostNameOf('LOCALHOST')).toBe('localhost');
	});

	it('裸 IPv6 不被当成「主机:端口」截断', () => {
		expect(hostNameOf('::1')).toBe('::1');
		expect(hostNameOf('fe80::1')).toBe('fe80::1');
	});

	it('结尾的点与空白一并规范化', () => {
		expect(hostNameOf(' localhost.:47824 ')).toBe('localhost');
	});

	it('缺失或畸形返回空串', () => {
		expect(hostNameOf(undefined)).toBe('');
		expect(hostNameOf('')).toBe('');
		expect(hostNameOf('[]:80')).toBe('');
	});
});

describe('本机主机名白名单', () => {
	it('回环、本机网卡地址与模拟器别名都在名单内', () => {
		const names = localHostnames();
		expect(names.has('localhost')).toBe(true);
		expect(names.has('127.0.0.1')).toBe(true);
		expect(names.has('::1')).toBe(true);
		expect(names.has('10.0.2.2')).toBe(true);
		for (const entries of Object.values(networkInterfaces())) {
			for (const entry of entries ?? []) {
				expect(names.has(entry.address.toLowerCase())).toBe(true);
			}
		}
	});

	it('同一份名单被缓存，网络变化后才重新枚举', () => {
		expect(localHostnames()).toBe(localHostnames());
		resetLocalHostnames();
		expect(localHostnames()).toBe(localHostnames());
	});

	it('本机名字放行，外部域名一律拒绝', () => {
		expect(isAllowedHost('localhost:47824')).toBe(true);
		expect(isAllowedHost('127.0.0.1')).toBe(true);
		expect(isAllowedHost('evil.com:47824')).toBe(false);
		expect(isAllowedHost('evil.com')).toBe(false);
		expect(isAllowedHost('')).toBe(false);
		// 看起来像内网 IP、但不是本机地址的，同样拒绝：服务不会在那个地址上被访问到
		expect(isAllowedHost('192.0.2.1:47824')).toBe(false);
	});
});

describe('Host 校验中间件', () => {
	it('本机名字放行到下一层', async () => {
		const { next } = await run('localhost:3020');
		expect(next).toHaveBeenCalledTimes(1);
	});

	it('DNS rebinding 形态的 Host 被拦在路由之前', async () => {
		const { next, ctx } = await run('evil.com:47824');
		expect(next).not.toHaveBeenCalled();
		expect(ctx.status).toBe(403);
		expect(ctx.body).toBe('请通过 localhost 或本机 IP 访问本服务');
	});

	it('没有 Host 头也拒绝', async () => {
		const { next, ctx } = await run('');
		expect(next).not.toHaveBeenCalled();
		expect(ctx.status).toBe(403);
	});
});
