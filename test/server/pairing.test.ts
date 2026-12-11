import { isUndefined } from '@wang-yige/utils';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	consumePairingCode,
	getPairingCode,
	getPairingSummary,
	issueToken,
	listDevices,
	resetPairingStateCache,
	revokeDevice,
	revokeTokens,
	rotatePairingCode,
	verifyToken,
	verifyTokenScope,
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
	if (isUndefined(originalDataDirectory)) {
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
		expect(await consumePairingCode('000000' === value ? '111111' : '000000')).toBeNull();
		expect(await consumePairingCode(value)).toBe('read');
		expect(await consumePairingCode(value)).toBeNull();
	});

	it('强制换码后旧码立即失效', async () => {
		const first = await getPairingCode(300_000);
		const rotated = await rotatePairingCode(300_000);
		expect(rotated.value).toMatch(/^\d{6}$/);
		expect(rotated.value).not.toBe(first.value);
		expect(await consumePairingCode(first.value)).toBeNull();
		expect(await consumePairingCode(rotated.value)).toBe('read');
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
		expect(await consumePairingCode(external)).toBe('read');
		expect(await consumePairingCode(generated.value)).toBeNull();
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

describe('设备记录', () => {
	it('配对时记下设备名、平台、来源地址与时间', async () => {
		const before = Date.now();
		const { deviceId } = await issueToken('read', { name: 'Pixel 7', platform: 'Android 15', ip: '192.168.1.20' });
		const [device] = await listDevices();
		expect(device).toMatchObject({
			id: deviceId,
			name: 'Pixel 7',
			platform: 'Android 15',
			scope: 'read',
			createdIp: '192.168.1.20',
			lastIp: '192.168.1.20',
		});
		expect(device.createdAt).toBeGreaterThanOrEqual(before);
		expect(device.lastSeenAt).toBe(device.createdAt);
	});

	/** 列表接口给前端用，绝不能把凭据哈希带出去 */
	it('列表不含 token 哈希，磁盘上也查不到明文 token', async () => {
		const { token } = await issueToken();
		const devices = await listDevices();
		expect(JSON.stringify(devices)).not.toContain(token);
		expect(Object.keys(devices[0])).not.toContain('hash');
	});

	it('最近配对的排在前面', async () => {
		const first = await issueToken('read', { name: '旧设备' });
		await new Promise((resolve) => setTimeout(resolve, 2));
		const second = await issueToken('read', { name: '新设备' });
		const names = (await listDevices()).map((device) => device.id);
		expect(names).toEqual([second.deviceId, first.deviceId]);
	});

	it('撤销单台设备只影响它自己，配对码与其它设备不受影响', async () => {
		const code = await getPairingCode(300_000);
		const kept = await issueToken('read', { name: '保留' });
		const removed = await issueToken('read', { name: '移除' });

		expect(await verifyTokenScope(removed.token)).toBe('read');
		expect(await revokeDevice(removed.deviceId)).toBe(true);
		expect(await verifyTokenScope(removed.token)).toBeNull();
		expect(await verifyTokenScope(kept.token)).toBe('read');
		// 另一台设备还在，配对码也还可用
		expect((await listDevices()).map((device) => device.id)).toEqual([kept.deviceId]);
		expect(await consumePairingCode(code.value)).toBe('read');
	});

	it('撤销不存在的设备返回 false，不做无意义的写盘', async () => {
		await issueToken();
		expect(await revokeDevice('0123456789abcdef')).toBe(false);
		expect((await getPairingSummary()).tokenCount).toBe(1);
	});

	/** 升级前的 token 没有 id，不补就无从「按设备撤销」 */
	it('旧记录读入时补一个设备 id，并按只读列出', async () => {
		const legacy = 'legacy-token-without-id';
		const hash = createHash('sha256').update(legacy).digest('hex');
		const file = path.join(dataDirectory, 'pairing.json');
		await fs.writeFile(file, JSON.stringify({ tokens: [{ hash, createdAt: 1, lastSeenAt: 2 }] }), 'utf8');
		resetPairingStateCache();

		const [device] = await listDevices();
		expect(device.id).toMatch(/^[0-9a-f]{16}$/);
		expect(device).toMatchObject({ name: '', platform: '', scope: 'read', createdIp: '' });
		expect(device.createdAt).toBe(1);
		// 补出来的 id 要落盘：再次读盘拿到的是同一个，否则列表里的 id 每次刷新都会变
		resetPairingStateCache();
		expect((await listDevices())[0].id).toBe(device.id);
		expect(await revokeDevice(device.id)).toBe(true);
		expect(await verifyToken(legacy)).toBe(false);
	});

	it('设备名去控制字符并按上限截断，不会撑大库文件', async () => {
		await issueToken('read', { name: `${'很长的机型名'.repeat(20)}\n\t`, platform: 'x'.repeat(200) });
		const [device] = await listDevices();
		expect(device.name.length).toBeLessThanOrEqual(40);
		expect(device.platform.length).toBeLessThanOrEqual(48);
		expect(device.name).not.toContain('\n');
	});

	it('来源地址随请求更新，换 IP 不影响 token 是否有效', async () => {
		const { token } = await issueToken('read', { ip: '192.168.1.20' });
		expect((await listDevices())[0].lastIp).toBe('192.168.1.20');

		expect(await verifyTokenScope(token, '192.168.1.99')).toBe('read');
		expect((await listDevices())[0]).toMatchObject({ createdIp: '192.168.1.20', lastIp: '192.168.1.99' });
	});
});

describe('设备权限', () => {
	it('默认签发只读 token', async () => {
		const { token, scope } = await issueToken();
		expect(scope).toBe('read');
		expect(await verifyTokenScope(token)).toBe('read');
	});

	it('管理 token 带 admin 权限，两者各自独立', async () => {
		const read = await issueToken('read');
		const admin = await issueToken('admin');
		expect(await verifyTokenScope(read.token)).toBe('read');
		expect(await verifyTokenScope(admin.token)).toBe('admin');
		expect((await getPairingSummary()).adminTokenCount).toBe(1);
	});

	it('无效 token 返回 null，而不是默认只读', async () => {
		expect(await verifyTokenScope('not-a-token')).toBeNull();
		expect(await verifyTokenScope('')).toBeNull();
	});

	/** 升级前的 `pairing.json` 里没有 scope 字段，那些 token 都是「只能看」的年代产物 */
	it('旧 token 缺 scope 字段时按只读处理', async () => {
		const legacy = 'legacy-token-value';
		const file = path.join(dataDirectory, 'pairing.json');
		const hash = createHash('sha256').update(legacy).digest('hex');
		await fs.writeFile(
			file,
			JSON.stringify({ code: null, tokens: [{ hash, createdAt: Date.now(), lastSeenAt: Date.now() }] }),
			'utf8',
		);
		await fs.utimes(file, new Date(), new Date(Date.now() + 5_000));
		expect(await verifyTokenScope(legacy)).toBe('read');
	});

	it('配对码携带权限，配出来的 token 继承它', async () => {
		const adminCode = await rotatePairingCode(300_000, 'admin');
		expect(adminCode.scope).toBe('admin');
		expect(await consumePairingCode(adminCode.value)).toBe('admin');

		const readCode = await rotatePairingCode(300_000, 'read');
		expect(readCode.scope).toBe('read');
		expect(await consumePairingCode(readCode.value)).toBe('read');
	});

	/**
	 * 两个权限各有独立码槽。
	 *
	 * 曾经是单槽：取另一种权限的码会把上一个顶掉。于是终端里 `pair code --admin`
	 * 拿到的管理码，会被「打开设置页」这一个只读码请求静默作废——屏幕上数字还在，
	 * 输入却提示「配对码不正确或已过期」，刷新后拿到新码才成功。
	 */
	it('先取管理码再取只读码，管理码依然可用', async () => {
		const adminCode = await getPairingCode(300_000, 'admin');
		const readCode = await getPairingCode(300_000, 'read');
		expect(readCode.value).not.toBe(adminCode.value);
		expect(await consumePairingCode(adminCode.value)).toBe('admin');
		expect(await consumePairingCode(readCode.value)).toBe('read');
	});

	it('先取只读码再取管理码，只读码依然可用', async () => {
		const readCode = await getPairingCode(300_000, 'read');
		const adminCode = await getPairingCode(300_000, 'admin');
		expect(adminCode.value).not.toBe(readCode.value);
		expect(await consumePairingCode(readCode.value)).toBe('read');
		expect(await consumePairingCode(adminCode.value)).toBe('admin');
	});

	/** 升级前的单槽格式：权限挂在码自己身上，读入后仍按那个权限使用 */
	it('旧单槽格式按码自带的权限读入', async () => {
		const file = path.join(dataDirectory, 'pairing.json');
		const value = '975310';
		await fs.writeFile(
			file,
			JSON.stringify({ code: { value, expiresAt: Date.now() + 300_000, scope: 'admin' }, tokens: [] }),
			'utf8',
		);
		await fs.utimes(file, new Date(), new Date(Date.now() + 5_000));
		expect(await consumePairingCode(value)).toBe('admin');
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
