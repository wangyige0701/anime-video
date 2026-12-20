import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { detectVideoContainer, type VideoContainer } from '~server/src/upload/container';

/**
 * 视频容器嗅探（`server/src/upload/container.ts`）。
 *
 * 生产上曾出现「所有合法 MP4 都被判不是视频容器」：`file-type` 的 `fileTypeFromFile()`
 * 动态 `import("strtok3")`，打包产物里没内联，运行时 `ERR_MODULE_NOT_FOUND` 被吞成 `null`。
 * 现在自己读头部 4100 字节再走 `fileTypeFromBuffer()`：这里用真实临时文件验证四种允许
 * 容器的头部都能被识别，且非视频/短文件/不存在的文件都返回 `null` 而非抛错。
 */

/** 四种容器的合法头部（与 `file-type` 识别所需字段一致） */
const HEADERS: Record<string, { name: string; container: VideoContainer; bytes: Buffer }> = {
	mp4: {
		name: 'sample.mp4',
		container: 'mp4',
		bytes: Buffer.concat([
			Buffer.from([0x00, 0x00, 0x00, 0x18]),
			Buffer.from('ftypmp42'),
			Buffer.from([0x00, 0x00, 0x00, 0x00]),
			Buffer.from('mp42isom'),
		]),
	},
	mkv: {
		name: 'sample.mkv',
		container: 'matroska',
		bytes: Buffer.from([
			0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81, 0x01, 0x42, 0xf2, 0x81, 0x04, 0x42,
			0xf3, 0x81, 0x08, 0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d, 0x42, 0x87, 0x81, 0x02,
		]),
	},
	flv: {
		name: 'sample.flv',
		container: 'flv',
		bytes: Buffer.from([0x46, 0x4c, 0x56, 0x01, 0x05, 0x00, 0x00, 0x00, 0x09, 0x00, 0x00, 0x00, 0x00]),
	},
	avi: {
		name: 'sample.avi',
		container: 'avi',
		bytes: Buffer.from('RIFF\x00\x00\x00\x00AVI LIST', 'latin1'),
	},
};

let directory = '';

beforeAll(async () => {
	directory = await fs.mkdtemp(path.join(os.tmpdir(), 'anime-container-'));
});

afterAll(async () => {
	await fs.rm(directory, { recursive: true, force: true });
});

describe('视频容器嗅探', () => {
	it.each(Object.values(HEADERS))('识别 $container 头部（$name）', async ({ name, container, bytes }) => {
		const target = path.join(directory, name);
		await fs.writeFile(target, bytes);
		expect(await detectVideoContainer(target)).toBe(container);
	});

	it('只读头部：头部之后的内容不影响识别', async () => {
		const target = path.join(directory, 'long.mp4');
		await fs.writeFile(target, Buffer.concat([HEADERS.mp4!.bytes, Buffer.alloc(64 * 1024, 0xff)]));
		expect(await detectVideoContainer(target)).toBe('mp4');
	});

	it('不是视频容器（改了扩展名的文本/空文件）返回 null', async () => {
		const text = path.join(directory, 'fake.mp4');
		await fs.writeFile(text, '这不是视频，只是一段文本');
		expect(await detectVideoContainer(text)).toBeNull();

		const single = path.join(directory, 'tiny.mp4');
		await fs.writeFile(single, Buffer.from([0x00]));
		expect(await detectVideoContainer(single)).toBeNull();
	});

	it('不存在的文件返回 null，不抛错', async () => {
		expect(await detectVideoContainer(path.join(directory, 'missing.mp4'))).toBeNull();
	});
});
