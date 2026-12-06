import http from 'node:http';
import { afterAll, describe, expect, it } from 'vitest';
import { requestJsonWithRetry } from '~server/src/integrations/http';

/**
 * 测试进程的出网闸门。
 *
 * 用例必须注入假上游：一旦有人忘了，这里要立刻失败，而不是真的去消耗 Bangumi 配额
 * 或模型 token。回环地址仍然放行，方便用例起本地假服务。
 */
describe('测试出网闸门', () => {
	it('拒绝外网请求', async () => {
		await expect(requestJsonWithRetry('https://api.bgm.tv/v0/search/subjects?limit=10&offset=0')).rejects.toThrow(
			/测试进程禁止访问外网/,
		);
	});

	it('放行回环地址', async () => {
		const server = http.createServer((request, response) => {
			response.writeHead(200, { 'Content-Type': 'application/json' });
			response.end(JSON.stringify({ data: [], total: 0, path: request.url }));
		});
		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
		const address = server.address();
		const port = typeof address === 'object' && address ? address.port : 0;

		try {
			const response = await requestJsonWithRetry<{ path: string }>(
				`http://127.0.0.1:${port}/v0/search/subjects?limit=10`,
			);
			expect(response.status).toBe(200);
			expect(response.data?.path).toBe('/v0/search/subjects?limit=10');
		} finally {
			await new Promise<void>((resolve) => server.close(() => resolve()));
		}
	});

	afterAll(() => {
		// 环境变量由 vitest 配置注入，这里不动它，避免影响同 worker 的其它用例
	});
});
