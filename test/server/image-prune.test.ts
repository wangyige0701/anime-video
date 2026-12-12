import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { hasRealImageDirectory } from '~server/src/library/image-prune';

/**
 * 删除前的 `.img` 目录复核。
 *
 * 这条判断挡的是「`.img` 被换成链接」：`getImageLibrary()` 枚举的是目录内容，链接会
 * 把另一个系列（或库外目录）的文件列成这个系列的，按路径字符串完全看不出来。
 */
const roots: string[] = [];

async function makeSeries() {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), 'anime-image-prune-'));
	roots.push(root);
	const series = path.join(root, '系列');
	await fs.mkdir(series);
	return { root, series };
}

afterEach(async () => {
	await Promise.all(roots.map((root) => fs.rm(root, { recursive: true, force: true })));
	roots.length = 0;
});

describe('hasRealImageDirectory', () => {
	it('真实的 .img 目录通过', async () => {
		const { series } = await makeSeries();
		await fs.mkdir(path.join(series, '.img'));
		expect(await hasRealImageDirectory(series)).toBe(true);
	});

	it('没有 .img 或 .img 是普通文件时不通过', async () => {
		const missing = await makeSeries();
		expect(await hasRealImageDirectory(missing.series)).toBe(false);

		const file = await makeSeries();
		await fs.writeFile(path.join(file.series, '.img'), '');
		expect(await hasRealImageDirectory(file.series)).toBe(false);
	});

	it('`.img` 是链接时不通过：列出来的是别人的文件', async () => {
		const { root, series } = await makeSeries();
		const shared = path.join(root, '另一个系列', '.img');
		await fs.mkdir(shared, { recursive: true });
		// Windows 用 Junction（普通用户可建）；其它平台 type 会被忽略，建目录软链
		try {
			await fs.symlink(shared, path.join(series, '.img'), 'junction');
		} catch {
			// 无权限建链接的环境跳过：这里要验证的是判定，不是建链能力
			return;
		}
		expect(await hasRealImageDirectory(series)).toBe(false);
	});
});
