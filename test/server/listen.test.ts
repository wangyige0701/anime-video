import { isUndefined } from '@wang-yige/utils';
import https from 'node:https';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAppServer, describeListenError } from '~server/cli/listen';
import { createCertificates } from '~server/src/cert';

const originalDataDirectory = process.env.ANIME_VIDEO_DATA_DIR;
let dataDirectory = '';

beforeAll(async () => {
	dataDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'anime-listen-'));
	process.env.ANIME_VIDEO_DATA_DIR = dataDirectory;
	await createCertificates();
});

afterAll(async () => {
	if (isUndefined(originalDataDirectory)) {
		delete process.env.ANIME_VIDEO_DATA_DIR;
	} else {
		process.env.ANIME_VIDEO_DATA_DIR = originalDataDirectory;
	}
	await fs.rm(dataDirectory, { recursive: true, force: true });
});

function createApp() {
	// 测试只需要一个最小的请求处理器，不引入 Koa 运行时依赖
	return {
		callback: () => (_request: http.IncomingMessage, response: http.ServerResponse) => {
			response.end('ok');
		},
	};
}

/** 取随机端口监听，避免占用固定端口 */
function listen(server: Awaited<ReturnType<typeof createAppServer>>) {
	return new Promise<number>((resolve, reject) => {
		server.once('error', reject);
		server.listen(0, '127.0.0.1', () => {
			const address = server.address();
			if (!address || typeof address === 'string') {
				reject(new Error('unexpected address'));
				return;
			}
			resolve(address.port);
		});
	});
}

function close(server: Awaited<ReturnType<typeof createAppServer>>) {
	return new Promise<void>((resolve) => server.close(() => resolve()));
}

function request(url: string, options: http.RequestOptions | https.RequestOptions) {
	return new Promise<string>((resolve, reject) => {
		const onResponse = (response: http.IncomingMessage) => {
			let body = '';
			response.setEncoding('utf8');
			response.on('data', (chunk: string) => (body += chunk));
			response.on('end', () => resolve(body));
		};
		const clientRequest = url.startsWith('https')
			? https.get(url, options as https.RequestOptions, onResponse)
			: http.get(url, options as http.RequestOptions, onResponse);
		clientRequest.once('error', reject);
	});
}

describe('服务监听', () => {
	it('http 协议直接按配置启动', async () => {
		const server = await createAppServer(createApp(), 'http');
		const port = await listen(server);
		await expect(request(`http://127.0.0.1:${port}/`, {})).resolves.toBe('ok');
		await close(server);
	});

	it('https 协议用同一套证书接管监听', async () => {
		const server = await createAppServer(createApp(), 'https');
		const port = await listen(server);
		await expect(request(`https://127.0.0.1:${port}/`, { rejectUnauthorized: false })).resolves.toBe('ok');
		await close(server);
	});

	it('端口占用时给出可执行的结论', () => {
		const error = Object.assign(new Error('listen EADDRINUSE'), { code: 'EADDRINUSE' });
		const described = describeListenError(error, 47824, 'server');
		expect(described.message).toContain('47824');
		expect(described.message).toContain('SERVER_PORT');
		expect(described.message).not.toContain('EADDRINUSE');
	});

	it('其它监听错误原样抛出，不吞掉真实原因', () => {
		const error = Object.assign(new Error('listen EACCES'), { code: 'EACCES' });
		expect(describeListenError(error, 47824, 'web')).toBe(error);
	});
});
