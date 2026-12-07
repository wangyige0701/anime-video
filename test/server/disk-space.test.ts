import { describe, expect, it } from 'vitest';
import { assertDiskSpace, formatBytes, readFreeBytes } from '~server/src/utils/disk';

/**
 * 磁盘剩余空间检查。
 *
 * `statfs` 注入假实现：真机上的可用空间会随其它进程变化，断言具体数值必然不稳。
 */

const GIB = 1024 ** 3;

/** 造一个固定大小的 statfs；`bavail` 是可用块数 */
function statfsOf(bytes: number, bsize = 4096) {
	return async () => ({ bsize, bavail: Math.floor(bytes / bsize) });
}

describe('可用空间读取', () => {
	it('用 bavail 而不是 bfree：不含 root 保留块', async () => {
		const free = await readFreeBytes('/data', async () => ({ bsize: 4096, bavail: 100 }));
		expect(free).toBe(409600);
	});

	it('目录不存在时把 ENOENT 抛给调用方，不吞成「空间不足」', async () => {
		await expect(
			readFreeBytes('/missing', async () => {
				throw Object.assign(new Error('no such file'), { code: 'ENOENT' });
			}),
		).rejects.toMatchObject({ code: 'ENOENT' });
	});
});

describe('阈值判断', () => {
	it('空间充足时返回可用字节数', async () => {
		await expect(assertDiskSpace('/data', 2 * GIB, statfsOf(10 * GIB))).resolves.toBeGreaterThan(9 * GIB);
	});

	it('空间不足时抛 507，文案带可用与要求的大小', async () => {
		await expect(assertDiskSpace('/data', 2 * GIB, statfsOf(512 * 1024 * 1024))).rejects.toMatchObject({
			code: 507,
			body: expect.stringContaining('磁盘剩余空间不足'),
		});
	});

	it('恰好等于阈值时放行（不因边界误拒）', async () => {
		await expect(assertDiskSpace('/data', 409600, statfsOf(409600))).resolves.toBe(409600);
	});
});

describe('字节格式化', () => {
	it('按量级选单位', () => {
		expect(formatBytes(0)).toBe('0 B');
		expect(formatBytes(512)).toBe('512 B');
		expect(formatBytes(1536)).toBe('1.5 KiB');
		expect(formatBytes(2 * GIB)).toBe('2.0 GiB');
	});
});
