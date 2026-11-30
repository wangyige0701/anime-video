import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { APP_TOKEN_COOKIE, APP_TOKEN_HEADER } from '~shared/pairing';
import { appToken } from '~server/middlewares/app-token';
import { issueToken, revokeTokens } from '~server/src/pairing/store';

const originalDataDirectory = process.env.ANIME_VIDEO_DATA_DIR;
let dataDirectory = '';
let token = '';

beforeAll(async () => {
	dataDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'anime-token-'));
	process.env.ANIME_VIDEO_DATA_DIR = dataDirectory;
	({ token } = await issueToken());
});

afterAll(async () => {
	await revokeTokens();
	if (originalDataDirectory === undefined) {
		delete process.env.ANIME_VIDEO_DATA_DIR;
	} else {
		process.env.ANIME_VIDEO_DATA_DIR = originalDataDirectory;
	}
	await fs.rm(dataDirectory, { recursive: true, force: true });
});

function createContext(options: {
	method?: string;
	path?: string;
	address?: string;
	headers?: Record<string, string>;
	cookies?: Record<string, string>;
}) {
	const headers = new Map(Object.entries(options.headers ?? {}).map(([key, value]) => [key.toLowerCase(), value]));
	return {
		method: options.method ?? 'GET',
		path: options.path ?? '/data/series',
		request: { socket: { remoteAddress: options.address ?? '192.168.1.20' } },
		get(name: string) {
			return headers.get(name.toLowerCase()) ?? '';
		},
		cookies: {
			get(name: string) {
				return (options.cookies ?? {})[name] ?? '';
			},
		},
	};
}

async function run(options: Parameters<typeof createContext>[0]) {
	const next = vi.fn(async () => void 0);
	const ctx = createContext(options);
	await appToken()(ctx as never, next);
	return next;
}

describe('配对校验中间件', () => {
	it('本机访问直接放行，PC 浏览器不需要配对', async () => {
		expect(await run({ address: '127.0.0.1' })).toHaveBeenCalledTimes(1);
		expect(await run({ address: '::1' })).toHaveBeenCalledTimes(1);
	});

	it('局域网未带 token 时拒绝', async () => {
		await expect(run({})).rejects.toMatchObject({ code: 401 });
	});

	it('伪造 token 同样拒绝', async () => {
		await expect(run({ headers: { [APP_TOKEN_HEADER]: 'not-a-token' } })).rejects.toMatchObject({ code: 401 });
	});

	it('请求头里的有效 token 放行', async () => {
		expect(await run({ headers: { [APP_TOKEN_HEADER]: token } })).toHaveBeenCalledTimes(1);
	});

	it('同站 cookie 里的有效 token 放行', async () => {
		expect(await run({ cookies: { [APP_TOKEN_COOKIE]: token } })).toHaveBeenCalledTimes(1);
	});

	it('预检与配对路径不需要 token', async () => {
		expect(await run({ method: 'OPTIONS' })).toHaveBeenCalledTimes(1);
		expect(await run({ method: 'POST', path: '/pair' })).toHaveBeenCalledTimes(1);
		expect(await run({ method: 'GET', path: '/pair/code' })).toHaveBeenCalledTimes(1);
	});

	it('关闭配对校验后全部放行', async () => {
		const config = __APP_CONFIG__ as { pairing: { enabled: boolean } };
		const original = config.pairing.enabled;
		config.pairing.enabled = false;
		try {
			expect(await run({})).toHaveBeenCalledTimes(1);
		} finally {
			config.pairing.enabled = original;
		}
	});
});
