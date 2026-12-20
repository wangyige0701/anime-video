import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { LibraryRoot, LIBRARY_FILE_NAME, LIBRARY_VERSION } from '~server/data/library';
import { decodeLibrary } from '~server/data/library/file';
import { makeEntityId, normalizeRelativePath } from '~server/data/library/ids';

const createdRoots: string[] = [];

async function makeRoot(name: string) {
	const root = path.join(os.tmpdir(), `anime-video-library-${process.pid}-${name}`);
	await fs.rm(root, { recursive: true, force: true });
	await fs.mkdir(root, { recursive: true });
	createdRoots.push(root);
	return root;
}

function seriesStore(overrides: Record<string, unknown> = {}) {
	return {
		id: 'a'.repeat(32),
		name: '某动画',
		title: '某动画',
		images: [],
		date: [] as [number?, number?],
		types: [],
		status: 0,
		description: '',
		mainSeasonId: '',
		mergedIds: [],
		mergedSeasonOrder: [],
		mergedImageOrder: [],
		seasons: [],
		...overrides,
	};
}

beforeEach(async () => {
	await LibraryRoot.reset();
});

afterAll(async () => {
	await LibraryRoot.reset();
	await Promise.all(createdRoots.map((root) => fs.rm(root, { recursive: true, force: true })));
});

describe('库文件 v2 与实体 id', () => {
	it('重复 id 的库文件直接拒绝，不在运行时静默覆盖缓存', () => {
		const base = { version: 2, idPrefix: 'a'.repeat(12) };
		const season = (overrides: Record<string, unknown> = {}) => ({
			id: 'b'.repeat(32),
			path: '正片',
			title: '正片',
			images: [],
			description: '',
			date: [] as [number?, number?],
			types: [],
			status: 0,
			subjectIds: [],
			asEntry: false,
			hostSeasonId: '',
			episodes: [],
			...overrides,
		});

		expect(() => decodeLibrary({ ...base, series: [seriesStore(), seriesStore()] })).toThrow('重复的系列 id');
		expect(() =>
			decodeLibrary({
				...base,
				series: [
					seriesStore({ seasons: [season()] }),
					seriesStore({ id: 'c'.repeat(32), seasons: [season()] }),
				],
			}),
		).toThrow('重复的季 id');
		expect(() =>
			decodeLibrary({
				...base,
				series: [
					seriesStore({ seasons: [season({ episodes: [{ id: 'd'.repeat(32) }, { id: 'd'.repeat(32) }] })] }),
				],
			}),
		).toThrow('重复的集 id');
	});

	it('flushAll 等待防抖窗口内的修改落盘', async () => {
		const root = await makeRoot('flush');
		const library = await LibraryRoot.load(root);
		const payload = await library.read();
		payload.push(seriesStore({ id: 'f'.repeat(32), name: '某动画' }));

		// 还没到 500ms 防抖窗口就退出：不 flush 的话这次修改会留在定时器里丢掉
		await LibraryRoot.flushAll();

		const file = JSON.parse(await fs.readFile(library.filePath, 'utf-8'));
		expect(file.series).toHaveLength(1);
		expect(file.series[0].name).toBe('某动画');
	});

	it('新库首次加载生成前缀、写入 .data/library.json 与初始化标记', async () => {
		const root = await makeRoot('new');
		const library = await LibraryRoot.load(root);

		expect(library.root).toBe(path.resolve(root));
		expect(library.idPrefix).toMatch(/^[a-f0-9]{12}$/);

		const file = JSON.parse(await fs.readFile(library.filePath, 'utf-8'));
		expect(file).toEqual({ version: 2, idPrefix: library.idPrefix, series: [] });

		const marker = JSON.parse(await fs.readFile(path.join(root, '.data', '.initialized'), 'utf-8'));
		expect(marker.version).toBe(LIBRARY_VERSION);
	});

	it('id = md5(前缀 + "/" + 库内相对路径)，与机器和盘符无关', async () => {
		const root = await makeRoot('id');
		const library = await LibraryRoot.load(root);

		const expected = createHash('md5').update(`${library.idPrefix}/某动画/第一季/01.mkv`).digest('hex');
		expect(library.makeId('某动画', '第一季', '01.mkv')).toBe(expected);

		// 换盘符/换挂载点不影响：把整个 .data 拷到另一个根，前缀与 id 保持一致
		const copyRoot = await makeRoot('id-copy');
		await fs.cp(path.join(root, '.data'), path.join(copyRoot, '.data'), { recursive: true });
		await LibraryRoot.reset();
		const copied = await LibraryRoot.load(copyRoot);
		expect(copied.idPrefix).toBe(library.idPrefix);
		expect(copied.makeId('某动画', '第一季', '01.mkv')).toBe(expected);
	});

	it('相对路径统一 POSIX 分隔与 NFC 归一化', () => {
		expect(normalizeRelativePath(['a', 'b'])).toBe('a/b');
		expect(normalizeRelativePath(['a\\b'])).toBe('a/b');
		expect(normalizeRelativePath([' a ', '', ' b '])).toBe('a/b');

		const composed = 'ガンダム'.normalize('NFC');
		const decomposed = 'ガンダム'.normalize('NFD');
		expect(decomposed).not.toBe(composed);
		expect(makeEntityId('9f3c1a7b0d42', ['x', decomposed])).toBe(makeEntityId('9f3c1a7b0d42', ['x', composed]));
	});

	it('图序键 = 前缀 + 相对路径，编码后可原样解码为绝对路径', async () => {
		const root = await makeRoot('image-order');
		const library = await LibraryRoot.load(root);
		const images = [path.join(root, '某动画', '.img', 'cover.jpg'), path.join(root, '某动画', '.img', 'bgm-1.jpg')];

		const keys = library.encodeImageOrder(images);
		expect(keys).toEqual([
			`${library.idPrefix}/某动画/.img/cover.jpg`,
			`${library.idPrefix}/某动画/.img/bgm-1.jpg`,
		]);
		expect(library.decodeImageOrder(keys)).toEqual(images);
		// 解析不到的键（库已移除）直接跳过，不抛错
		expect(library.decodeImageOrder([...keys, 'ffffffffffff/不存在/a.jpg'])).toEqual(images);
	});

	it('写盘前清掉 series[].path：配置里不出现绝对路径', async () => {
		const root = await makeRoot('strip-path');
		const filePath = path.join(root, '.data', LIBRARY_FILE_NAME);
		await fs.mkdir(path.dirname(filePath), { recursive: true });
		await fs.writeFile(
			filePath,
			JSON.stringify({
				version: 2,
				idPrefix: 'aaaaaaaaaaaa',
				series: [seriesStore({ path: 'D:\\media\\某动画' })],
			}),
			'utf-8',
		);

		const library = await LibraryRoot.load(root);
		const configs = await library.read();
		expect((configs[0] as { path?: string }).path).toBe('D:\\media\\某动画');

		await library.save();
		const saved = JSON.parse(await fs.readFile(filePath, 'utf-8'));
		expect(saved.series[0].path).toBeUndefined();
		expect(saved.version).toBe(2);
	});

	it('缺 version 但有合法前缀时按 v2 加载并补写版本号', async () => {
		const root = await makeRoot('no-version');
		const filePath = path.join(root, '.data', LIBRARY_FILE_NAME);
		await fs.mkdir(path.dirname(filePath), { recursive: true });
		await fs.writeFile(filePath, JSON.stringify({ idPrefix: 'bbbbbbbbbbbb', series: [] }), 'utf-8');

		const library = await LibraryRoot.load(root);
		expect(library.idPrefix).toBe('bbbbbbbbbbbb');
		expect(JSON.parse(await fs.readFile(filePath, 'utf-8')).version).toBe(2);
	});

	it('两个库前缀重复时 loadAll 直接报冲突，不猜哪个是正本', async () => {
		const root = await makeRoot('prefix-a');
		const copiedRoot = await makeRoot('prefix-b');
		await LibraryRoot.load(root);
		await fs.cp(path.join(root, '.data'), path.join(copiedRoot, '.data'), { recursive: true });
		await LibraryRoot.reset();

		await expect(LibraryRoot.loadAll([root, copiedRoot])).rejects.toThrow('前缀重复');
	});
});
