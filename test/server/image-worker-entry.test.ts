import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { findImageWorkerEntry } from '~server/src/library/image-hash';

/**
 * 图片哈希 worker 入口的定位。
 *
 * 这一段没有按固定相对层级写：发布态的调用方被拆进 `dist/server/chunks/**`，chunk 名带
 * 控制器名时还会多出一层目录，层级不固定。定位失败不会报错，只会静默退回主线程哈希，
 * 所以必须用「每种实际层级都找得到」把口径钉死。
 */
const roots: string[] = [];

/** 建出「发布态 dist/server」骨架，返回产物根目录 */
async function makeDist() {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), 'anime-image-worker-'));
	roots.push(root);
	const dist = path.join(root, 'dist', 'server');
	await fs.mkdir(dist, { recursive: true });
	return dist;
}

afterEach(async () => {
	await Promise.all(roots.map((root) => fs.rm(root, { recursive: true, force: true })));
	roots.length = 0;
});

describe('findImageWorkerEntry', () => {
	it('每个 chunk 层级都能找到 dist/server 下的打包入口', async () => {
		const dist = await makeDist();
		const entry = path.join(dist, 'image-worker.js');
		await fs.writeFile(entry, '');

		const layouts = [
			'chunks', // chunks/ImageController~web~server.js
			path.join('chunks', 'common~controller'), // chunks/组/X.js
			path.join('chunks', 'common~controller', 'BangumiController~controller'), // chunks/组/组/X.js
			// 实测最深的一层：chunk 名里带两段控制器路径
			path.join(
				'chunks',
				'common~cli~controller',
				'BangumiController~controller',
				'DownloadController~controller',
			),
			'', // 直接打进入口文件：server.js
		];
		for (const layout of layouts) {
			const from = path.join(dist, layout);
			await fs.mkdir(from, { recursive: true });
			expect(findImageWorkerEntry(from), layout).toBe(entry);
		}
	});

	it('开发态找到源码入口，优先 .mjs', async () => {
		const dist = await makeDist();
		const source = path.join(dist, 'src', 'library');
		await fs.mkdir(source, { recursive: true });
		const mjs = path.join(source, 'image-worker.mjs');
		await fs.writeFile(mjs, '');
		expect(findImageWorkerEntry(source)).toBe(mjs);

		// 同目录同时有打包名时以源码入口为准（开发态跑的是它）
		await fs.writeFile(path.join(source, 'image-worker.js'), '');
		expect(findImageWorkerEntry(source)).toBe(mjs);
	});

	it('找不到时返回 null，由调用方退回主线程', async () => {
		const dist = await makeDist();
		const from = path.join(dist, 'chunks');
		await fs.mkdir(from, { recursive: true });
		expect(findImageWorkerEntry(from)).toBeNull();
	});

	it('向上查找没有层数上限：产物层级变了也不会退回主线程', async () => {
		const dist = await makeDist();
		const deep = path.join(dist, 'a', 'b', 'c', 'd', 'e');
		await fs.mkdir(deep, { recursive: true });
		const entry = path.join(dist, 'image-worker.js');
		await fs.writeFile(entry, '');
		expect(findImageWorkerEntry(deep)).toBe(entry);
	});
});
