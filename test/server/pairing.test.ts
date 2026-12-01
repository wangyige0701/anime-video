import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	consumePairingCode,
	getPairingCode,
	getPairingSummary,
	issueToken,
	resetPairingStateCache,
	revokeTokens,
	rotatePairingCode,
	verifyToken,
} from '~server/src/pairing/store';
import {
	isAttemptBlocked,
	recordAttemptFailure,
	recordAttemptSuccess,
	resetAttemptBuckets,
} from '~server/src/pairing/attempts';

const originalDataDirectory = process.env.ANIME_VIDEO_DATA_DIR;
let dataDirectory = '';

beforeAll(async () => {
	dataDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'anime-pairing-'));
	process.env.ANIME_VIDEO_DATA_DIR = dataDirectory;
});

afterAll(async () => {
	if (originalDataDirectory === undefined) {
		delete process.env.ANIME_VIDEO_DATA_DIR;
	} else {
		process.env.ANIME_VIDEO_DATA_DIR = originalDataDirectory;
	}
	await fs.rm(dataDirectory, { recursive: true, force: true });
});

beforeEach(async () => {
	await revokeTokens();
	resetPairingStateCache();
	resetAttemptBuckets();
});

describe('配对码', () => {
	it('是固定长度的纯数字', async () => {
		const { value, expiresAt } = await getPairingCode(300_000);
		expect(value).toMatch(/^\d{6}$/);
		expect(expiresAt).toBeGreaterThan(Date.now());
	});

	it('有效期内重复读取拿到同一个码', async () => {
		const first = await getPairingCode(300_000);
		const second = await getPairingCode(300_000);
		expect(second.value).toBe(first.value);
		expect(second.expiresAt).toBe(first.expiresAt);
	});

	it('过期后换新码', async () => {
		const expired = await getPairingCode(-1);
		const fresh = await getPairingCode(300_000);
		expect(fresh.expiresAt).toBeGreaterThan(expired.expiresAt);
	});

	it('只能使用一次，错误的码不消耗有效码', async () => {
		const { value } = await getPairingCode(300_000);
		expect(await consumePairingCode('000000' === value ? '111111' : '000000')).toBe(false);
		expect(await consumePairingCode(value)).toBe(true);
		expect(await consumePairingCode(value)).toBe(false);
	});

	it('强制换码后旧码立即失效', async () => {
		const first = await getPairingCode(300_000);
		const rotated = await rotatePairingCode(300_000);
		expect(rotated.value).toMatch(/^\d{6}$/);
		expect(rotated.value).not.toBe(first.value);
		expect(await consumePairingCode(first.value)).toBe(false);
		expect(await consumePairingCode(rotated.value)).toBe(true);
	});

	/**
	 * `pair code` 是独立进程：它直接写 `pairing.json`，而服务端早就把状态读进内存了。
	 * 只用一次性缓存的话，终端里显示的码服务端看不见，配对会失败且查不出原因。
	 */
	it('另一个进程写入的配对码，服务端下一次请求就能校验通过', async () => {
		const generated = await getPairingCode(300_000);
		const external = generated.value === '246813' ? '135792' : '246813';
		const file = path.join(dataDirectory, 'pairing.json');
		const expiresAt = Date.now() + 300_000;
		await fs.writeFile(file, JSON.stringify({ code: { value: external, expiresAt }, tokens: [] }), 'utf8');
		// 单独进程写盘与本地缓存可能落在同一毫秒，显式推后 mtime 模拟「更新的写入」
		await fs.utimes(file, new Date(), new Date(Date.now() + 5_000));

		expect(await getPairingSummary()).toMatchObject({ codeExpiresAt: expiresAt });
		expect(await consumePairingCode(external)).toBe(true);
		expect(await consumePairingCode(generated.value)).toBe(false);
	});
});

describe('长期 token', () => {
	it('签发的 token 可校验，伪造的不行', async () => {
		const { token } = await issueToken();
		expect(await verifyToken(token)).toBe(true);
		expect(await verifyToken(`${token}x`)).toBe(false);
		expect(await verifyToken('')).toBe(false);
	});

	it('磁盘上只有哈希，没有明文 token', async () => {
		const { token } = await issueToken();
		const content = await fs.readFile(path.join(dataDirectory, 'pairing.json'), 'utf8');
		expect(content).not.toContain(token);
		expect(JSON.parse(content).tokens).toHaveLength(1);
	});

	it('清除后旧 token 立即失效', async () => {
		const { token } = await issueToken();
		expect(await revokeTokens()).toBe(1);
		expect(await verifyToken(token)).toBe(false);
		expect((await getPairingSummary()).tokenCount).toBe(0);
	});

	it('多台设备各自独立', async () => {
		const first = await issueToken();
		const second = await issueToken();
		expect(await revokeTokens()).toBe(2);
		expect(await verifyToken(first.token)).toBe(false);
		expect(await verifyToken(second.token)).toBe(false);
	});
});

describe('配对尝试限流', () => {
	it('连续失败到阈值后拒绝，成功后清零', () => {
		const source = '192.168.1.9';
		for (let index = 0; index < 10; index++) {
			recordAttemptFailure(source);
		}
		expect(isAttemptBlocked(source)).toBe(true);
		recordAttemptSuccess(source);
		expect(isAttemptBlocked(source)).toBe(false);
	});

	it('不同来源互不影响', () => {
		recordAttemptFailure('192.168.1.10');
		expect(isAttemptBlocked('192.168.1.11')).toBe(false);
	});
});
