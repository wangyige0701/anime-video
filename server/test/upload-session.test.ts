import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { UPLOAD_ACTIVE_SESSION_MAX, UPLOAD_SESSION_TTL_MS } from '~shared/upload-limits';
import { writeUploadChunk } from '~server/src/upload/chunks';
import {
	createUploadSession,
	dropUploadSession,
	expiresAtOf,
	pruneUploadSessions,
	requireUploadSession,
	resetUploadSessions,
	uploadSessionCount,
} from '~server/src/upload/session';

/**
 * 上传会话与分片。
 *
 * 全部在临时目录里真写文件、不 Mock：这条链路的价值就在「偏移与磁盘一致」，
 * 把文件系统换成假的就测不到超量回滚与并发覆盖。控制器层（`Season` 反查、越权拒绝）
 * 由类型与权限用例守着，这里只测会话与分片本身。
 */

const dirs: string[] = [];

async function tempDir(name: string) {
	const dir = path.join(os.tmpdir(), `anime-upload-${process.pid}-${name}`);
	await fs.rm(dir, { recursive: true, force: true });
	await fs.mkdir(dir, { recursive: true });
	dirs.push(dir);
	return dir;
}

/** 造一个会话：分片大小取小值，测试里不用真造 8MiB */
function sessionOf(dir: string, size: number, chunkSize = 8) {
	return createUploadSession({
		kind: 'video',
		seriesId: 'series-test',
		seasonId: 'season-test',
		targetDir: dir,
		fileName: '第 01 集.mkv',
		size,
		chunkSize,
	});
}

const chunk = (bytes: number, fill = 1) => Readable.from([Buffer.alloc(bytes, fill)]);

beforeEach(() => {
	resetUploadSessions();
});

afterAll(async () => {
	await Promise.all(dirs.map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

describe('会话', () => {
	it('创建后给出分片大小、过期时间与已传 0 字节', async () => {
		const dir = await tempDir('create');
		const now = 1_000_000;
		const session = createUploadSession(
			{ kind: 'video', seriesId: 'series-test', targetDir: dir, fileName: 'a.mkv', size: 100, chunkSize: 64 },
			now,
		);
		expect(session.chunkSize).toBe(64);
		expect(session.received).toBe(0);
		expect(expiresAtOf(session)).toBe(now + UPLOAD_SESSION_TTL_MS);
		// 临时文件是点文件：扫描不登记、图片选择器也不会返回它
		expect(path.basename(session.partPath).startsWith('.upload-')).toBe(true);
		expect(path.dirname(session.partPath)).toBe(dir);
	});

	it('过期后取会话是 410，不是 404', async () => {
		const dir = await tempDir('expired');
		const session = sessionOf(dir, 16);
		// 时间基准必须从会话自己算：`sessionOf` 用的是 Date.now()
		expect(() => requireUploadSession(session.uploadId, expiresAtOf(session))).toThrowError(
			expect.objectContaining({ code: 410 }),
		);
	});

	it('过期会话被清理，不再占上限', async () => {
		const dir = await tempDir('prune');
		const session = sessionOf(dir, 16);
		expect(uploadSessionCount()).toBe(1);
		expect(pruneUploadSessions(expiresAtOf(session) + 1)).toBe(1);
		expect(uploadSessionCount()).toBe(0);
	});

	it('会话数达到上限时 429，不会无界增长', async () => {
		const dir = await tempDir('limit');
		for (let index = 0; index < UPLOAD_ACTIVE_SESSION_MAX; index++) {
			sessionOf(dir, 16);
		}
		expect(() => sessionOf(dir, 16)).toThrowError(expect.objectContaining({ code: 429 }));
	});

	it('放弃后不可再续传', async () => {
		const dir = await tempDir('drop');
		const session = sessionOf(dir, 16);
		dropUploadSession(session.uploadId);
		expect(() => requireUploadSession(session.uploadId)).toThrowError(expect.objectContaining({ code: 404 }));
	});
});

describe('分片写入', () => {
	it('顺序写完三段，.part 大小等于累计字节', async () => {
		const dir = await tempDir('sequential');
		const session = sessionOf(dir, 20);

		expect((await writeUploadChunk(session.uploadId, 0, chunk(8))).received).toBe(8);
		expect((await writeUploadChunk(session.uploadId, 1, chunk(8))).received).toBe(16);
		// 最后一片只有 4 字节：允许短于 chunkSize，但不能再多
		expect((await writeUploadChunk(session.uploadId, 2, chunk(4))).received).toBe(20);

		const stats = await fs.stat(session.partPath);
		expect(stats.size).toBe(20);
	});

	it('乱序（跳片）返回 409，文件不变', async () => {
		const dir = await tempDir('out-of-order');
		const session = sessionOf(dir, 24);

		await expect(writeUploadChunk(session.uploadId, 1, chunk(8))).rejects.toMatchObject({ code: 409 });
		await expect(fs.stat(session.partPath)).rejects.toThrow();
	});

	it('分片超量返回 400 并截回写前长度', async () => {
		const dir = await tempDir('overflow');
		const session = sessionOf(dir, 32);

		await writeUploadChunk(session.uploadId, 0, chunk(8));
		await expect(writeUploadChunk(session.uploadId, 1, chunk(9))).rejects.toMatchObject({ code: 400 });

		// 关键：半片数据不能留在文件里，否则后续分片的偏移全部错位
		expect((await fs.stat(session.partPath)).size).toBe(8);
		expect(session.received).toBe(8);
	});

	it('空分片被拒绝', async () => {
		const dir = await tempDir('empty');
		const session = sessionOf(dir, 16);
		await expect(writeUploadChunk(session.uploadId, 0, Readable.from([]))).rejects.toMatchObject({ code: 400 });
		expect((await fs.stat(session.partPath)).size).toBe(0);
	});

	it('片序号超出总大小直接 400', async () => {
		const dir = await tempDir('index-range');
		const session = sessionOf(dir, 16);
		await expect(writeUploadChunk(session.uploadId, 5, chunk(8))).rejects.toMatchObject({ code: 400 });
	});

	it('同一会话并发写第一片：只有一个成功，另一个 409', async () => {
		const dir = await tempDir('concurrent');
		const session = sessionOf(dir, 24);
		const results = await Promise.allSettled([
			writeUploadChunk(session.uploadId, 0, chunk(8, 1)),
			writeUploadChunk(session.uploadId, 0, chunk(8, 2)),
		]);
		const codes = results.map((item) =>
			item.status === 'fulfilled' ? 'ok' : (item.reason as { code?: number }).code,
		);
		expect(codes.filter((code) => code === 'ok')).toHaveLength(1);
		expect(codes).toContain(409);
		expect((await fs.stat(session.partPath)).size).toBe(8);
	});

	it('磁盘上的文件被外部改动时以文件为准，偏移按实际大小判断', async () => {
		const dir = await tempDir('external');
		const session = sessionOf(dir, 24);
		await writeUploadChunk(session.uploadId, 0, chunk(8));
		// 模拟进程重启后内存清零但 .part 还在：内存值被人为改回 0
		session.received = 0;
		// 第 1 片仍应按磁盘上的 8 字节对齐，而不是按内存的 0
		expect((await writeUploadChunk(session.uploadId, 1, chunk(8))).received).toBe(16);
	});

	it('过期会话写分片返回 410', async () => {
		const dir = await tempDir('expired-write');
		const session = sessionOf(dir, 16);
		await expect(
			writeUploadChunk(session.uploadId, 0, chunk(8), Date.now() + UPLOAD_SESSION_TTL_MS + 1),
		).rejects.toMatchObject({ code: 410 });
	});
});
