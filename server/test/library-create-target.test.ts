import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import { afterAll, describe, expect, it } from 'vitest';
import { resolveCreateTarget } from '~server/src/library/paths';

const roots: string[] = [];

async function makeRoot(name: string) {
	const root = path.join(os.tmpdir(), `anime-video-create-${process.pid}-${name}`);
	await fs.rm(root, { recursive: true, force: true });
	await fs.mkdir(root, { recursive: true });
	roots.push(root);
	return root;
}

/** 默认授权：目标在 root 内（含 root 自身） */
function allowInside(root: string) {
	return async (target: string) => {
		const relative = path.relative(root, path.resolve(target));
		return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
	};
}

afterAll(async () => {
	await Promise.all(roots.map((root) => fs.rm(root, { recursive: true, force: true })));
});

describe('创建目录目标', () => {
	it('在父目录下创建一级目录并返回绝对路径', async () => {
		const root = await makeRoot('create');
		const target = await resolveCreateTarget(root, ' 某动画 ', allowInside(root));
		expect(target).toBe(path.join(root, '某动画'));
		expect((await fs.stat(target)).isDirectory()).toBe(true);
	});

	it('目标已存在时返回冲突，不改动已有内容', async () => {
		const root = await makeRoot('conflict');
		await fs.mkdir(path.join(root, '某动画'));
		await fs.writeFile(path.join(root, '某动画', 'keep.txt'), 'mine');

		await expect(resolveCreateTarget(root, '某动画', allowInside(root))).rejects.toMatchObject({ code: 409 });
		expect(await fs.readFile(path.join(root, '某动画', 'keep.txt'), 'utf-8')).toBe('mine');
	});

	it('名称非法时不创建任何东西', async () => {
		const root = await makeRoot('invalid');
		for (const name of ['..', 'a/b', '.data', '.img', 'CON']) {
			await expect(resolveCreateTarget(root, name, allowInside(root))).rejects.toMatchObject({ code: 400 });
		}
		expect(await fs.readdir(root)).toEqual([]);
	});

	it('父目录不在允许范围时拒绝', async () => {
		const root = await makeRoot('parent');
		const outside = async () => false;
		await expect(resolveCreateTarget(root, '某动画', outside)).rejects.toMatchObject({ code: 403 });
		expect(await fs.readdir(root)).toEqual([]);
	});

	it('创建后复核失败时回滚目录（防 TOCTOU）', async () => {
		const root = await makeRoot('toctou');
		const targetPath = path.join(root, '某动画');
		const predicate = async (target: string) => path.resolve(target) === path.resolve(root);
		await expect(resolveCreateTarget(root, '某动画', predicate)).rejects.toMatchObject({ code: 403 });
		await expect(fs.access(targetPath)).rejects.toThrow();
	});
});
