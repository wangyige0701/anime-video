import http from 'node:http';
import { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { isAllowedEngineUrl, normalizeEngineUrl } from '~shared/download-defaults';
import { settingsUpdateSchema } from '~server/src/schema/settings';
import { infohashOf } from '~server/src/downloader/magnet';
import { createAria2Engine } from '~server/src/downloader/aria2';
import { createQbittorrentEngine, resetQbittorrentSessions } from '~server/src/downloader/qbittorrent';

/**
 * 下载引擎适配器。
 *
 * 用本地假服务器而不是 mock `requestJson`：适配器的问题几乎全在「协议细节」上
 * （表单还是 JSON、哪个字段决定写盘路径、登录失败是 200 + 文本），对着一个会校验
 * 请求体的假服务写，才能真的挡住这类回归。
 */

const HASH = 'a'.repeat(40);
const MAGNET = `magnet:?xt=urn:btih:${HASH}&dn=test`;

interface FakeServer {
	url: string;
	/** 收到的请求，按顺序记录；断言用 */
	requests: Array<{ method: string; path: string; body: string; headers: http.IncomingHttpHeaders }>;
	close(): Promise<void>;
}

async function startServer(handler: (server: FakeServer, req: http.IncomingMessage, res: http.ServerResponse) => void) {
	const server: FakeServer = {
		url: '',
		requests: [],
		close: () => Promise.resolve(),
	};
	const instance = http.createServer((req, res) => {
		const chunks: Buffer[] = [];
		req.on('data', (chunk: Buffer) => chunks.push(chunk));
		req.on('end', () => {
			server.requests.push({
				method: req.method ?? '',
				path: req.url ?? '',
				body: Buffer.concat(chunks).toString('utf8'),
				headers: req.headers,
			});
			handler(server, req, res);
		});
	});
	await new Promise<void>((resolve) => instance.listen(0, '127.0.0.1', resolve));
	const address = instance.address() as AddressInfo;
	server.url = `http://127.0.0.1:${address.port}`;
	server.close = () => new Promise<void>((resolve) => instance.close(() => resolve()));
	return server;
}

function json(res: http.ServerResponse, payload: unknown, status = 200) {
	res.writeHead(status, { 'Content-Type': 'application/json' });
	res.end(JSON.stringify(payload));
}

function text(res: http.ServerResponse, body: string, headers: Record<string, string> = {}) {
	res.writeHead(200, { 'Content-Type': 'text/plain', ...headers });
	res.end(body);
}

afterEach(() => {
	resetQbittorrentSessions();
});

describe('磁力 infohash', () => {
	it('取 40 位十六进制并归一化为小写', () => {
		expect(infohashOf(`magnet:?xt=urn:btih:${'AB'.repeat(20)}&dn=x`)).toBe('ab'.repeat(20));
		expect(infohashOf(MAGNET)).toBe(HASH);
	});

	it('不是 BT 磁力时返回 undefined', () => {
		expect(infohashOf('')).toBeUndefined();
		expect(infohashOf('https://example.com/a.torrent')).toBeUndefined();
		// base32 的 32 位写法不支持：蜜柑全是 hex，宁可不认也不做隐式转换
		expect(infohashOf(`magnet:?xt=urn:btih:${'A'.repeat(32)}`)).toBeUndefined();
		expect(infohashOf('magnet:?dn=only-name')).toBeUndefined();
	});

	it('参数顺序无关，跳过前面的无关项', () => {
		expect(infohashOf(`magnet:?dn=name&tr=http://t/a&xt=urn:btih:${HASH}`)).toBe(HASH);
	});
});

describe('下载器地址校验', () => {
	it('允许本机与局域网的 http 地址（下载器就在用户自己机器上）', () => {
		expect(isAllowedEngineUrl('http://127.0.0.1:8080')).toBe(true);
		expect(isAllowedEngineUrl('http://192.168.1.5:6800')).toBe(true);
		expect(isAllowedEngineUrl('https://qb.example.com')).toBe(true);
	});

	it('拒绝非 http(s)、内嵌凭据、带路径或查询', () => {
		expect(isAllowedEngineUrl('file:///c:/windows')).toBe(false);
		expect(isAllowedEngineUrl('ftp://127.0.0.1:21')).toBe(false);
		expect(isAllowedEngineUrl('http://user:pass@127.0.0.1:8080')).toBe(false);
		expect(isAllowedEngineUrl('http://127.0.0.1:8080/api/v2')).toBe(false);
		expect(isAllowedEngineUrl('http://127.0.0.1:8080/?x=1')).toBe(false);
		expect(isAllowedEngineUrl('127.0.0.1:8080')).toBe(false);
	});

	it('地址归一化去掉结尾斜杠，空白视为未配置', () => {
		expect(normalizeEngineUrl(' http://127.0.0.1:8080/// ')).toBe('http://127.0.0.1:8080');
		expect(normalizeEngineUrl('')).toBe('');
		expect(normalizeEngineUrl(undefined)).toBe('');
	});
});

describe('设置补丁里的引擎段', () => {
	it('接受合法的引擎配置', () => {
		const result = settingsUpdateSchema.safeParse({
			download: {
				engine: {
					kind: 'qbittorrent',
					url: 'http://127.0.0.1:8080',
					username: 'admin',
					password: 'p@ss',
				},
			},
		});
		expect(result.success).toBe(true);
	});

	it('未知 kind、非法地址与多余字段一律拒绝', () => {
		expect(settingsUpdateSchema.safeParse({ download: { engine: { kind: 'transmission' } } }).success).toBe(false);
		expect(
			settingsUpdateSchema.safeParse({ download: { engine: { url: 'http://user:pass@127.0.0.1:8080' } } })
				.success,
		).toBe(false);
		expect(
			settingsUpdateSchema.safeParse({ download: { engine: { url: 'http://127.0.0.1:8080', savePath: '/x' } } })
				.success,
		).toBe(false);
	});

	it('空地址与 kind=none 是合法输入', () => {
		expect(settingsUpdateSchema.safeParse({ download: { engine: { url: '' } } }).success).toBe(true);
		expect(settingsUpdateSchema.safeParse({ download: { engine: { kind: 'none' } } }).success).toBe(true);
	});
});

describe('qBittorrent 适配器', () => {
	it('登录拿 SID、加种关掉自动管理、按 hash 查进度', async () => {
		let infoProgress = 0.4;
		const server = await startServer((_self, req, res) => {
			const path = req.url ?? '';
			if (path === '/api/v2/auth/login') {
				text(res, 'Ok.', { 'Set-Cookie': 'SID=abc123; path=/' });
				return;
			}
			if (path === '/api/v2/torrents/add') {
				text(res, 'Ok.');
				return;
			}
			if (path.startsWith('/api/v2/torrents/info')) {
				json(res, [{ state: 'downloading', progress: infoProgress, save_path: 'D:/library/作品/第 01 季' }]);
				return;
			}
			if (path === '/api/v2/app/webapiVersion') {
				text(res, '2.11.2');
				return;
			}
			res.writeHead(404).end('nope');
		});
		try {
			const engine = createQbittorrentEngine({ url: server.url, username: 'admin', password: 'secret' });

			const added = await engine.add({ magnet: MAGNET, savePath: 'D:/library/作品/第 01 季' });
			expect(added.taskId).toBe(HASH);

			const addRequest = server.requests.find((item) => item.path === '/api/v2/torrents/add')!;
			const form = new URLSearchParams(addRequest.body);
			expect(form.get('urls')).toBe(MAGNET);
			expect(form.get('savepath')).toBe('D:/library/作品/第 01 季');
			// 不关掉自动管理，qB 会把文件挪到分类目录，落位就找不到
			expect(form.get('autoTMM')).toBe('false');
			expect(addRequest.headers['content-type']).toContain('application/x-www-form-urlencoded');

			const status = await engine.status(HASH);
			expect(status).toMatchObject({ state: 'downloading', progress: 0.4 });

			infoProgress = 1;
			expect(await engine.status(HASH)).toMatchObject({ state: 'completed', progress: 1 });

			// 第二次调用复用会话：只登录一次
			expect(server.requests.filter((item) => item.path === '/api/v2/auth/login')).toHaveLength(1);
			expect(server.requests.find((item) => item.path.startsWith('/api/v2/torrents/info'))!.headers.cookie).toBe(
				'SID=abc123',
			);
		} finally {
			await server.close();
		}
	});

	it('登录失败（200 + Fails.）报密码错误，不是当成成功', async () => {
		const server = await startServer((_self, _req, res) => {
			text(res, 'Fails.');
		});
		try {
			const engine = createQbittorrentEngine({ url: server.url, username: 'admin', password: 'wrong' });
			await expect(engine.probe()).rejects.toMatchObject({ code: 502 });
			await expect(engine.probe()).rejects.toThrow('用户名与密码');
		} finally {
			await server.close();
		}
	});

	it('任务不在下载器里时如实报错，不假装还在下', async () => {
		const server = await startServer((_self, req, res) => {
			if ((req.url ?? '') === '/api/v2/auth/login') {
				text(res, 'Ok.', { 'Set-Cookie': 'SID=s1; path=/' });
				return;
			}
			json(res, []);
		});
		try {
			const engine = createQbittorrentEngine({ url: server.url, username: 'u', password: '' });
			const status = await engine.status(HASH);
			expect(status.state).toBe('error');
			expect(status.message).toContain('不在下载器');
		} finally {
			await server.close();
		}
	});

	it('磁力里没有 infohash 时当场拒绝，不去打扰下载器', async () => {
		const server = await startServer((_self, _req, res) => text(res, 'Ok.'));
		const engine = createQbittorrentEngine({ url: server.url, username: 'u', password: '' });
		await expect(engine.add({ magnet: 'magnet:?dn=x', savePath: '/tmp' })).rejects.toThrow('infohash');
		await server.close();
	});
});

describe('aria2 适配器', () => {
	/** 假 JSON-RPC：按方法名分派，顺便把每次调用记录进 `requests` 供断言 */
	async function startAria2(options: { status: () => string; completed?: () => string; total?: () => string }) {
		return await startServer((self, req, res) => {
			if (req.url !== '/jsonrpc') {
				res.writeHead(404).end('nope');
				return;
			}
			const payload = JSON.parse(self.requests[self.requests.length - 1]!.body) as {
				method: string;
				params: unknown[];
			};
			const reply = (result: unknown) => json(res, { jsonrpc: '2.0', id: 'anime-video', result });
			if (payload.method === 'aria2.addUri') {
				reply('gid-1');
				return;
			}
			if (payload.method === 'aria2.tellStatus') {
				reply({
					status: options.status(),
					completedLength: options.completed?.() ?? '0',
					totalLength: options.total?.() ?? '0',
					dir: 'D:/library/作品/第 01 季',
				});
				return;
			}
			if (payload.method === 'aria2.getVersion') {
				reply({ version: '1.37.0' });
				return;
			}
			reply('OK');
		});
	}

	it('用 token 鉴权、按 gid 查状态、完成时进度归一为 1', async () => {
		let state = 'active';
		let completed = '500';
		const server = await startAria2({ status: () => state, completed: () => completed, total: () => '1000' });
		try {
			const engine = createAria2Engine({ url: server.url, secret: 's3cret' });

			const added = await engine.add({ magnet: MAGNET, savePath: 'D:/library/作品/第 01 季' });
			expect(added.taskId).toBe('gid-1');

			const addPayload = JSON.parse(server.requests[0]!.body) as { method: string; params: unknown[] };
			expect(addPayload.method).toBe('aria2.addUri');
			// token 必须是第一个参数，这是 aria2 的约定
			expect(addPayload.params[0]).toBe('token:s3cret');
			expect(addPayload.params[1]).toEqual([MAGNET]);
			expect(addPayload.params[2]).toEqual({ dir: 'D:/library/作品/第 01 季' });
			expect(server.requests[0]!.headers['content-type']).toContain('application/json');

			expect(await engine.status('gid-1')).toMatchObject({ state: 'downloading', progress: 0.5 });

			state = 'complete';
			completed = '1000';
			expect(await engine.status('gid-1')).toMatchObject({ state: 'completed', progress: 1 });

			expect(await engine.probe()).toContain('1.37.0');
		} finally {
			await server.close();
		}
	});

	it('任务被移除与下载出错分别给出原因', async () => {
		let state = 'removed';
		const server = await startAria2({ status: () => state });
		try {
			const engine = createAria2Engine({ url: server.url, secret: '' });
			expect((await engine.status('gid-1')).message).toContain('移除');

			state = 'error';
			const failed = await engine.status('gid-1');
			expect(failed.state).toBe('error');
			expect(failed.message).toBeTruthy();
		} finally {
			await server.close();
		}
	});

	it('RPC 错误（密钥不对）翻成可读原因', async () => {
		const server = await startServer((_self, _req, res) => {
			json(res, { jsonrpc: '2.0', id: 'anime-video', error: { code: 24, message: 'Unauthorized' } });
		});
		try {
			const engine = createAria2Engine({ url: server.url, secret: 'wrong' });
			await expect(engine.probe()).rejects.toMatchObject({ code: 502 });
			await expect(engine.probe()).rejects.toThrow('RPC 密钥');
		} finally {
			await server.close();
		}
	});
});
