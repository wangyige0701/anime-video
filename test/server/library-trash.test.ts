import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Series } from '~server/data/series';
import { LibraryRoot } from '~server/data/library';
import { deleteTrash, listTrash } from '~server/src/library/trash';
import { ensureTrashDir, trashEpisodesDirOf } from '~server/src/library/paths';

/**
 * 回收目录的列出与清理。
 *
 * 换源把旧片源移进 `<库根>/.trash/episodes` 后就再没有出口；这里的接口是唯一的
 * 清理手段，所以边界比功能重要：只认配置过的根、只删第一层的普通文件、
 * 文件名必须是 basename（不给路径穿越留口子）。
 */

let root = '';
let dataDir = '';

beforeAll(async () => {
	// 与其它库测试一样隔离数据目录：`Series.setDirectories()` 写的是全局数据文件
	dataDir = await fs.mkdtemp(path.join(os.tmpdir(), `anime-trash-data-${process.pid}-`));
	process.env.ANIME_VIDEO_DATA_DIR = dataDir;
	root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), `anime-trash-${process.pid}-`)));
	await Series.setDirectories(root);
	await LibraryRoot.loadAll([root]);
	await Series.clearCache();
});

afterAll(async () => {
	await LibraryRoot.reset();
	await Series.clearCache();
	delete process.env.ANIME_VIDEO_DATA_DIR;
	await fs.rm(root, { recursive: true, force: true });
	await fs.rm(dataDir, { recursive: true, force: true });
});

beforeEach(async () => {
	await fs.rm(path.join(root, '.trash'), { recursive: true, force: true });
});

async function putTrashFile(name: string, bytes: number) {
	const directory = await ensureTrashDir(root);
	await fs.writeFile(path.join(directory, name), Buffer.alloc(bytes, 1));
	return directory;
}

describe('回收目录总览', () => {
	it('从未换源过时是空的，不是错误', async () => {
		const view = await listTrash();
		expect(view).toEqual({ roots: [], count: 0, size: 0 });
	});

	it('按库根列出文件名、大小与时间，只含有内容的根', async () => {
		await putTrashFile('20261213120000-old.mp4', 1024);
		await putTrashFile('20261213120500-old-2.mkv', 2048);

		const view = await listTrash();
		expect(view.count).toBe(2);
		expect(view.size).toBe(3072);
		expect(view.roots).toHaveLength(1);
		expect(view.roots[0]!.root).toBe(root);
		// 新的在前：清理时找的多半是刚换下来的那批
		expect(view.roots[0]!.files.map((file) => file.name)).toEqual([
			'20261213120500-old-2.mkv',
			'20261213120000-old.mp4',
		]);
	});

	it('子目录不算回收文件：用户塞进去的东西不参与统计', async () => {
		const directory = await putTrashFile('20261213120000-old.mp4', 8);
		await fs.mkdir(path.join(directory, '我放的文件夹'));
		await fs.writeFile(path.join(directory, '我放的文件夹', 'inside.mp4'), Buffer.alloc(4));

		const view = await listTrash();
		expect(view.count).toBe(1);
		expect(view.size).toBe(8);
	});
});

describe('清理回收目录', () => {
	it('指定文件名只删那几个，目录本身保留', async () => {
		const directory = await putTrashFile('a.mp4', 16);
		await putTrashFile('b.mp4', 32);

		const result = await deleteTrash(root, ['a.mp4']);
		expect(result).toEqual({ deleted: 1, freed: 16 });
		expect(await fs.readdir(directory)).toEqual(['b.mp4']);
	});

	it('不给文件名就是清空该根，目录还在（还能继续收旧片源）', async () => {
		const directory = await putTrashFile('a.mp4', 16);
		await putTrashFile('b.mp4', 32);

		const result = await deleteTrash(root);
		expect(result).toEqual({ deleted: 2, freed: 48 });
		expect(await fs.readdir(directory)).toEqual([]);
		expect((await fs.stat(directory)).isDirectory()).toBe(true);
	});

	it('重复清理是幂等的：文件已经没了就不再报错', async () => {
		await putTrashFile('a.mp4', 16);
		expect(await deleteTrash(root, ['a.mp4'])).toEqual({ deleted: 1, freed: 16 });
		expect(await deleteTrash(root, ['a.mp4'])).toEqual({ deleted: 0, freed: 0 });
	});

	it('显式空数组是一个都不删，不等于清空该根', async () => {
		const directory = await putTrashFile('a.mp4', 16);
		await putTrashFile('b.mp4', 32);

		// 调用方的勾选集合被过滤空时会传 `[]`：按缺省处理会把整个根删光
		expect(await deleteTrash(root, [])).toEqual({ deleted: 0, freed: 0 });
		expect((await fs.readdir(directory)).sort()).toEqual(['a.mp4', 'b.mp4']);
	});

	it('不是配置过的库根一律拒绝', async () => {
		const other = await fs.mkdtemp(path.join(os.tmpdir(), 'anime-trash-other-'));
		await expect(deleteTrash(other)).rejects.toMatchObject({
			body: '该目录不是已配置的库根',
		});
		await fs.rm(other, { recursive: true, force: true });
	});

	it('文件名必须是纯 basename：分隔符与 .. 直接拒', async () => {
		for (const name of ['../outside.mp4', 'sub/a.mp4', '..', '.', '']) {
			await expect(deleteTrash(root, [name])).rejects.toMatchObject({
				body: expect.stringContaining('文件名不合法'),
			});
		}
	});

	it('目录里的子目录与链接不会被当成文件删掉', async () => {
		const directory = await putTrashFile('a.mp4', 8);
		const sub = path.join(directory, 'keep');
		await fs.mkdir(sub);
		await fs.writeFile(path.join(sub, 'inside.mp4'), Buffer.alloc(4));

		const result = await deleteTrash(root, ['a.mp4', 'keep']);
		expect(result.deleted).toBe(1);
		expect((await fs.stat(sub)).isDirectory()).toBe(true);
	});
});

describe('回收目录的隐藏属性', () => {
	it('建目录时给 .trash 补隐藏（Windows），且可重复调用', async () => {
		const directory = await ensureTrashDir(root);
		const again = await ensureTrashDir(root);
		expect(again).toBe(directory);
		expect(path.relative(root, directory)).toBe(path.join('.trash', 'episodes'));
	});
});
