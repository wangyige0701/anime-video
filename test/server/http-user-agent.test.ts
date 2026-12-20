import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { APP_USER_AGENT } from '~shared/user-agent';
import { requestBinary, requestJson, requestJsonWithRetry, requestText } from '~server/src/integrations/http';

/**
 * 出网请求的 User-Agent 注入。
 *
 * 上游普遍按 UA 放行 / 限流（Bangumi 直接拒绝没有自定义 UA 的请求），所以默认值由
 * `integrations/http.ts` 统一注入，集成模块不再各自写字面量。这里用回环上的假上游
 * 抓真实请求头，验证「默认有、能覆盖、覆盖不分大小写」三件事。
 */
const opened: Server[] = [];

afterEach(async () => {
	await Promise.all(
		opened.splice(0).map(
			(server) =>
				new Promise<void>((resolve) => {
					server.closeAllConnections();
					server.close(() => resolve());
				}),
		),
	);
});

interface Captured {
	url: string;
	userAgent: string | undefined;
	accept: string | undefined;
}

/** 起一个回显请求头的假上游，返回访问地址与「最后一次请求」的抓取结果 */
async function startEcho() {
	const captured: Captured[] = [];
	const server = createServer((request, response) => {
		captured.push({
			url: request.url ?? '',
			userAgent: request.headers['user-agent'],
			accept: request.headers.accept,
		});
		response.writeHead(200, { 'content-type': 'application/json' });
		response.end(JSON.stringify({ ok: true }));
	});
	opened.push(server);
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	const { port } = server.address() as AddressInfo;
	return { base: `http://127.0.0.1:${port}`, captured };
}

describe('出网请求的 User-Agent', () => {
	it('JSON 请求默认带内置标识', async () => {
		const { base, captured } = await startEcho();

		await requestJson(`${base}/v0/subjects/1`);

		expect(captured.at(-1)?.userAgent).toBe(APP_USER_AGENT);
	});

	it('调用方传 User-Agent 时覆盖默认值', async () => {
		const { base, captured } = await startEcho();

		await requestJson(`${base}/v0/subjects/1`, { headers: { 'User-Agent': 'custom-agent/2.0' } });

		expect(captured.at(-1)?.userAgent).toBe('custom-agent/2.0');
	});

	it('小写 user-agent 也能覆盖，不会发出两个同名头', async () => {
		const { base, captured } = await startEcho();

		await requestJson(`${base}/data`, { headers: { 'user-agent': 'custom-agent/3.0' } });

		// 两个同名头会被 Node 合并成「默认值, custom」，这里必须只有一个值
		expect(captured.at(-1)?.userAgent).toBe('custom-agent/3.0');
	});

	it('文本与二进制请求共用同一套默认头', async () => {
		const { base, captured } = await startEcho();

		await requestText(`${base}/RSS/Search?searchstr=x`, { maxBytes: 1024 });
		expect(captured.at(-1)?.userAgent).toBe(APP_USER_AGENT);
		expect(captured.at(-1)?.accept).toContain('application/rss+xml');

		// 图片下载同样带标识；Accept 仍是二进制通道自己的值，不被 JSON 通道覆盖
		await requestBinary(`${base}/img/1.jpg`, { maxBytes: 1024 });
		expect(captured.at(-1)?.userAgent).toBe(APP_USER_AGENT);
		expect(captured.at(-1)?.accept).toBe('image/*,*/*');
	});

	it('重试时沿用同一份头', async () => {
		const seen: (string | undefined)[] = [];
		let attempts = 0;
		const server = createServer((request, response) => {
			seen.push(request.headers['user-agent']);
			attempts += 1;
			if (attempts === 1) {
				response.writeHead(503);
				response.end('busy');
				return;
			}
			response.writeHead(200, { 'content-type': 'application/json' });
			response.end(JSON.stringify({ ok: true }));
		});
		opened.push(server);
		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
		const { port } = server.address() as AddressInfo;

		await requestJsonWithRetry(`http://127.0.0.1:${port}/retry`, {
			headers: { 'User-Agent': 'retry-agent/1.0' },
		});

		expect(seen).toEqual(['retry-agent/1.0', 'retry-agent/1.0']);
	});
});
