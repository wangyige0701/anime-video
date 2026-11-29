import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { requestJson } from '~server/src/integrations/http';

/**
 * 连接复用是「并发 + 串行」都受益的优化：串行时省的是每次握手的固定开销。
 * 这里起一个本地服务数 TCP 连接数，直接验证复用是否真的发生。
 */
describe('HTTP 连接复用', () => {
	let server: http.Server;
	let base = '';
	let connections = 0;

	beforeAll(async () => {
		server = http.createServer((_request, response) => {
			response.setHeader('Content-Type', 'application/json');
			response.end('{"ok":true}');
		});
		server.on('connection', () => {
			connections++;
		});
		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
		const { port } = server.address() as AddressInfo;
		base = `http://127.0.0.1:${port}`;
	});

	afterAll(async () => {
		// 先断开空闲的 keep-alive 连接，否则 close 会一直等它们自然超时
		server.closeAllConnections();
		await new Promise<void>((resolve) => server.close(() => resolve()));
	});

	it('连续请求复用同一条连接', async () => {
		const first = await requestJson(`${base}/a`);
		const second = await requestJson(`${base}/b`);
		const third = await requestJson(`${base}/c`);
		expect(first.status).toBe(200);
		expect(second.status).toBe(200);
		expect(third.status).toBe(200);
		expect(connections).toBe(1);
	});
});
