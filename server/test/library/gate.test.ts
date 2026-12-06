import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { E_LIBRARY_NEEDS_MIGRATION, LibraryRoot, inspectLibrary } from '~server/data/library';
import { DATA_DIR_NAME, legacyLibraryFileName as LEGACY_FILE } from '~server/src/library/paths';

const createdRoots: string[] = [];

async function makeRoot(name: string) {
	const root = path.join(os.tmpdir(), `anime-video-gate-${process.pid}-${name}`);
	await fs.rm(root, { recursive: true, force: true });
	await fs.mkdir(root, { recursive: true });
	createdRoots.push(root);
	return root;
}

beforeEach(async () => {
	await LibraryRoot.reset();
});

afterAll(async () => {
	await LibraryRoot.reset();
	await Promise.all(createdRoots.map((root) => fs.rm(root, { recursive: true, force: true })));
});

describe('库加载门禁：运行时只认 v2', () => {
	it('只有根目录旧格式 .video.json 时拒绝加载，且不改动任何文件', async () => {
		const root = await makeRoot('legacy');
		const legacyPath = path.join(root, LEGACY_FILE);
		const legacyContent = JSON.stringify([{ id: 'f'.repeat(32), path: root, seasons: [] }]);
		await fs.writeFile(legacyPath, legacyContent, 'utf-8');
		const before = await fs.stat(legacyPath);

		await expect(LibraryRoot.load(root)).rejects.toThrow(E_LIBRARY_NEEDS_MIGRATION);

		expect(await fs.readFile(legacyPath, 'utf-8')).toBe(legacyContent);
		const after = await fs.stat(legacyPath);
		expect(after.mtimeMs).toBe(before.mtimeMs);
		await expect(fs.access(path.join(root, DATA_DIR_NAME))).rejects.toThrow();
	});

	it('两代库文件并存时按冲突拒绝，不猜保留哪一份', async () => {
		const root = await makeRoot('both');
		await fs.writeFile(path.join(root, LEGACY_FILE), '[]', 'utf-8');
		await fs.mkdir(path.join(root, DATA_DIR_NAME), { recursive: true });
		await fs.writeFile(
			path.join(root, DATA_DIR_NAME, 'library.json'),
			JSON.stringify({ version: 2, idPrefix: 'aaaaaaaaaaaa', series: [] }),
			'utf-8',
		);

		await expect(LibraryRoot.load(root)).rejects.toThrow('不可用');
		const inspection = await inspectLibrary(root);
		expect(inspection.state).toBe('conflict');
	});

	it('有 .initialized 但缺 library.json 视为误删，提示从 backup 恢复', async () => {
		const root = await makeRoot('damaged');
		await fs.mkdir(path.join(root, DATA_DIR_NAME), { recursive: true });
		await fs.writeFile(path.join(root, DATA_DIR_NAME, '.initialized'), '{"version":2}', 'utf-8');

		await expect(LibraryRoot.load(root)).rejects.toThrow('恢复');
		expect((await inspectLibrary(root)).state).toBe('damaged');
	});

	it('.data 里有无法识别的文件时拒绝接管，绝不覆盖用户目录', async () => {
		const root = await makeRoot('unknown');
		await fs.mkdir(path.join(root, DATA_DIR_NAME), { recursive: true });
		await fs.writeFile(path.join(root, DATA_DIR_NAME, 'notes.txt'), 'mine', 'utf-8');

		await expect(LibraryRoot.load(root)).rejects.toThrow('无法识别');
		expect(await fs.readFile(path.join(root, DATA_DIR_NAME, 'notes.txt'), 'utf-8')).toBe('mine');
	});

	it('根目录 .video.json 是对象（v2 形状）时按旧开发遗留拒绝，迁移脚本不接管', async () => {
		const root = await makeRoot('legacy-object');
		await fs.writeFile(
			path.join(root, LEGACY_FILE),
			JSON.stringify({ version: 2, idPrefix: 'aaaaaaaaaaaa', series: [] }),
			'utf-8',
		);

		await expect(LibraryRoot.load(root)).rejects.toThrow('旧开发版本遗留');
		expect((await inspectLibrary(root)).state).toBe('invalid');
	});

	it('版本高于程序支持值时拒绝加载，提示升级程序', async () => {
		const root = await makeRoot('future');
		await fs.mkdir(path.join(root, DATA_DIR_NAME), { recursive: true });
		await fs.writeFile(
			path.join(root, DATA_DIR_NAME, 'library.json'),
			JSON.stringify({ version: 99, idPrefix: 'aaaaaaaaaaaa', series: [] }),
			'utf-8',
		);

		await expect(LibraryRoot.load(root)).rejects.toThrow('请升级程序');
		expect((await inspectLibrary(root)).state).toBe('unsupported-version');
	});

	it('库文件损坏时拒绝加载并保留原文件，不用空库覆盖', async () => {
		const root = await makeRoot('corrupt');
		const filePath = path.join(root, DATA_DIR_NAME, 'library.json');
		await fs.mkdir(path.dirname(filePath), { recursive: true });
		await fs.writeFile(filePath, '{ not json', 'utf-8');

		await expect(LibraryRoot.load(root)).rejects.toThrow('不可用');
		expect(await fs.readFile(filePath, 'utf-8')).toBe('{ not json');
	});

	it('库文件无前缀但 series 为空时当作新库：补写前缀，不丢数据', async () => {
		const root = await makeRoot('no-prefix-empty');
		const filePath = path.join(root, DATA_DIR_NAME, 'library.json');
		await fs.mkdir(path.dirname(filePath), { recursive: true });
		await fs.writeFile(filePath, JSON.stringify({ version: 2, series: [] }), 'utf-8');

		expect((await inspectLibrary(root)).state).toBe('new');
		const library = await LibraryRoot.load(root);
		expect(library.idPrefix).toMatch(/^[a-f0-9]{12}$/);
		const written = JSON.parse(await fs.readFile(filePath, 'utf-8'));
		expect(written.idPrefix).toBe(library.idPrefix);
	});

	it('库文件无前缀但已有系列时拒绝加载，不猜前缀', async () => {
		const root = await makeRoot('no-prefix-series');
		const filePath = path.join(root, DATA_DIR_NAME, 'library.json');
		await fs.mkdir(path.dirname(filePath), { recursive: true });
		const content = JSON.stringify({ version: 2, series: [{ id: 'x', name: '某动画', seasons: [] }] });
		await fs.writeFile(filePath, content, 'utf-8');

		await expect(LibraryRoot.load(root)).rejects.toThrow('idPrefix');
		expect((await inspectLibrary(root)).state).toBe('invalid');
		expect(await fs.readFile(filePath, 'utf-8')).toBe(content);
	});

	it('未来版本且无前缀的空库仍按「不支持版本」拒绝，不能被当作新库覆盖', async () => {
		const root = await makeRoot('future-no-prefix');
		const filePath = path.join(root, DATA_DIR_NAME, 'library.json');
		await fs.mkdir(path.dirname(filePath), { recursive: true });
		const content = JSON.stringify({ version: 99, series: [] });
		await fs.writeFile(filePath, content, 'utf-8');

		await expect(LibraryRoot.load(root)).rejects.toThrow('请升级程序');
		expect((await inspectLibrary(root)).state).toBe('unsupported-version');
		expect(await fs.readFile(filePath, 'utf-8')).toBe(content);
	});

	it('空 .data 目录（含 Windows desktop.ini）视为新库', async () => {
		const root = await makeRoot('empty-data');
		await fs.mkdir(path.join(root, DATA_DIR_NAME), { recursive: true });
		await fs.writeFile(path.join(root, DATA_DIR_NAME, 'desktop.ini'), '', 'utf-8');

		expect((await inspectLibrary(root)).state).toBe('new');
		const library = await LibraryRoot.load(root);
		expect(library.idPrefix).toMatch(/^[a-f0-9]{12}$/);
	});
});
