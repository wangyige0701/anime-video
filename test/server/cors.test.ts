import { describe, expect, it, vi } from 'vitest';
import type { Context } from 'koa';
import config from '~shared/config-parser';
import { cors } from '~server/middlewares/cors';

const SERVER_PORT = String(config.server.port);
const WEB_PORT = String(config.web.port);

/** 只包含中间件实际用到的字段，避免为一条规则启动整个 Koa */
function createContext(options: { method?: string; headers?: Record<string, string> }) {
	const headers = new Map(Object.entries(options.headers ?? {}).map(([key, value]) => [key.toLowerCase(), value]));
	const written = new Map<string, string>();
	const varied: string[] = [];
	const ctx = {
		method: options.method ?? 'GET',
		status: 404,
		get(name: string) {
			return headers.get(name.toLowerCase()) ?? '';
		},
		set(name: string, value: string) {
			written.set(name.toLowerCase(), value);
		},
		vary(name: string) {
			varied.push(name);
		},
	};
	return { ctx, written, varied };
}

async function run(options: { method?: string; headers?: Record<string, string> }) {
	const { ctx, written, varied } = createContext(options);
	const next = vi.fn(async () => void 0);
	await cors()(ctx as unknown as Context, next);
	return { written, varied, next, status: ctx.status };
}

const sameHost = { origin: `http://localhost:${WEB_PORT}`, host: `localhost:${SERVER_PORT}` };

describe('cors 中间件', () => {
	it('同主机来源回显 Origin 并带上 Vary', async () => {
		const { written, varied, next } = await run({ headers: sameHost });
		expect(written.get('access-control-allow-origin')).toBe(`http://localhost:${WEB_PORT}`);
		// 配对 token 走同站 cookie，跨端口请求需要 credentials 模式
		expect(written.get('access-control-allow-credentials')).toBe('true');
		expect(varied).toContain('Origin');
		expect(next).toHaveBeenCalledTimes(1);
	});

	it('局域网 IP 访问时按实际来源回显', async () => {
		const { written } = await run({
			headers: { origin: `http://192.168.1.5:${WEB_PORT}`, host: `192.168.1.5:${SERVER_PORT}` },
		});
		expect(written.get('access-control-allow-origin')).toBe(`http://192.168.1.5:${WEB_PORT}`);
	});

	it('跨站来源不回 CORS 头，但仍放行给 CSRF 判定', async () => {
		const { written, next } = await run({
			headers: { origin: 'https://evil.example.com', host: `localhost:${SERVER_PORT}` },
		});
		expect(written.has('access-control-allow-origin')).toBe(false);
		expect(next).toHaveBeenCalledTimes(1);
	});

	it('没有 Origin 的请求（curl、同源导航）不加头', async () => {
		const { written } = await run({ headers: { host: `localhost:${SERVER_PORT}` } });
		expect(written.has('access-control-allow-origin')).toBe(false);
	});

	it('预检直接 204，并回显请求头与方法', async () => {
		const { written, next, status } = await run({
			method: 'OPTIONS',
			headers: { ...sameHost, 'access-control-request-headers': 'x-csrf-token, content-type' },
		});
		expect(status).toBe(204);
		expect(next).not.toHaveBeenCalled();
		expect(written.get('access-control-allow-headers')).toBe('x-csrf-token, content-type');
		expect(written.get('access-control-allow-methods')).toContain('PUT');
		expect(written.get('access-control-max-age')).toBe('600');
	});

	it('预检没有声明请求头时默认放行 CSRF 头', async () => {
		const { written } = await run({ method: 'OPTIONS', headers: sameHost });
		expect(written.get('access-control-allow-headers')).toBe('x-csrf-token, x-app-token');
	});

	it('跨站预检不下发任何 CORS 头', async () => {
		const { written, next, status } = await run({
			method: 'OPTIONS',
			headers: { origin: 'https://evil.example.com', host: `localhost:${SERVER_PORT}` },
		});
		expect(written.has('access-control-allow-origin')).toBe(false);
		expect(written.has('access-control-allow-methods')).toBe(false);
		expect(status).toBe(404);
		expect(next).toHaveBeenCalledTimes(1);
	});
});
