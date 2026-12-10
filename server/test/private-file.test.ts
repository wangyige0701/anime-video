import fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, describe, expect, it } from 'vitest';
import { restrictFileToOwner } from '~server/src/utils/private-file';

/**
 * 凭据文件的权限收紧。
 *
 * 这条用例只证明「收紧之后本人还能读写、继承来的访问权确实没了」——
 * Windows 上没有第二个账户可用来实测「别人读不到」，所以用 `icacls` 输出里的 `(I)`
 * 继承标记作判据：`/inheritance:r` 之后一个 `(I)` 都不该剩。
 */

const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'anime-video-private-'));
const run = promisify(execFile);

afterAll(async () => {
	await fs.rm(directory, { recursive: true, force: true });
});

async function icaclsOutput(target: string) {
	// 中文 Windows 的 icacls 输出是 GBK，这里只找结构标记（`(I)`、账户名），不读说明文字；
	// 用 buffer 转字符串避免编码错误直接让 execFile 抛错
	const { stdout } = await run('icacls', [target], { encoding: 'buffer' });
	return String(stdout);
}

describe('restrictFileToOwner', () => {
	it('收紧后本人仍能读写（不能把自己锁在外面）', async () => {
		const file = path.join(directory, 'settings.json');
		await fs.writeFile(file, '{"apiKey":"sk-test"}');
		expect(await fs.readFile(file, 'utf8')).toBe('{"apiKey":"sk-test"}');

		await restrictFileToOwner(file);

		// 覆盖写与读取都要还成功：收紧写坏了 ACL 会让应用读不到自己的配置，比不收紧更糟
		await fs.writeFile(file, '{"apiKey":"sk-next"}');
		expect(await fs.readFile(file, 'utf8')).toBe('{"apiKey":"sk-next"}');
	});

	it('目标不存在时返回 false，不抛错', async () => {
		const missing = path.join(directory, 'not-created.json');
		await expect(restrictFileToOwner(missing)).resolves.toBe(false);
	});

	it('重复收紧是幂等的', async () => {
		const file = path.join(directory, 'repeat.json');
		await fs.writeFile(file, 'x');
		const first = await restrictFileToOwner(file);
		const second = await restrictFileToOwner(file);
		expect(second).toBe(first);
		expect(await fs.readFile(file, 'utf8')).toBe('x');
	});

	it('Windows：继承 ACE 被清掉，本人仍在访问列表里', async () => {
		if (process.platform !== 'win32') {
			return;
		}
		const file = path.join(directory, 'authority.key');
		await fs.writeFile(file, 'PRIVATE KEY');

		const restricted = await restrictFileToOwner(file);
		expect(restricted).toBe(true);

		const output = await icaclsOutput(file);
		expect(output).not.toContain('(I)');
		const account = (process.env.USERNAME ?? '').toLowerCase();
		expect(account).not.toBe('');
		expect(output.toLowerCase()).toContain(account);
	});

	it('POSIX：mode 收到 0600', async () => {
		if (process.platform === 'win32') {
			return;
		}
		const file = path.join(directory, 'posix.key');
		await fs.writeFile(file, 'PRIVATE KEY');
		expect(await restrictFileToOwner(file)).toBe(true);
		const stats = await fs.stat(file);
		expect(stats.mode & 0o777).toBe(0o600);
	});
});
