import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import { afterAll, describe, expect, it } from 'vitest';
import {
	DATA_DIR_NAME,
	LIBRARY_FILE_NAME,
	TRASH_DIR_NAME,
	assertUserReadablePath,
	assertUserWritablePath,
	dataDirOf,
	isDataDirPath,
	isInternalDirPath,
	libraryFileOf,
	trashEpisodesDirOf,
} from '~server/src/library/paths';
import {
	DATA_DIR_NAME as SHARED_DATA_DIR,
	IMAGE_DIR_NAME,
	IMAGE_REFERENCE_PREFIX,
	TRASH_DIR_NAME as SHARED_TRASH_DIR,
} from '~shared/library-dirs';

describe('库内数据目录路径判定', () => {
	it('按路径段识别 .data，不做字符串 includes', () => {
		expect(isDataDirPath('/media/.data/library.json')).toBe(true);
		expect(isDataDirPath('D:\\media\\.data')).toBe(true);
		// Windows 大小写不敏感
		expect(isDataDirPath('D:\\media\\.DATA\\library.json')).toBe(true);
		// 名字相近但不是 .data 段
		expect(isDataDirPath('D:\\media\\.data2\\a.json')).toBe(false);
		expect(isDataDirPath('D:\\media\\a.data\\b.json')).toBe(false);
		expect(isDataDirPath('D:\\media\\某动画\\.img\\cover.jpg')).toBe(false);
		// `..` 归一化后仍能识别
		expect(isDataDirPath('D:\\media\\某动画\\..\\.data\\library.json')).toBe(true);
	});

	it('写入命中 .data 返回 403，读取按不存在处理', () => {
		expect(() => assertUserWritablePath(path.join('D:', 'media', '.data', 'library.json'))).toThrow();
		try {
			assertUserWritablePath(path.join('D:', 'media', '.data'));
		} catch (error) {
			expect((error as { code?: number }).code).toBe(403);
		}
		expect(() => assertUserWritablePath(path.join('D:', 'media', '某动画', '.img', 'cover.jpg'))).not.toThrow();

		try {
			assertUserReadablePath(path.join('D:', 'media', '.data', 'library.json'));
			throw new Error('应当抛出 404');
		} catch (error) {
			expect((error as { code?: number }).code).toBe(404);
		}
	});

	it('常量与拼路径保持单一来源', () => {
		const root = path.resolve(os.tmpdir(), 'anime-video-paths');
		expect(dataDirOf(root)).toBe(path.join(root, DATA_DIR_NAME));
		expect(libraryFileOf(root)).toBe(path.join(root, DATA_DIR_NAME, LIBRARY_FILE_NAME));
		expect(trashEpisodesDirOf(root)).toBe(path.join(root, TRASH_DIR_NAME, 'episodes'));
	});
});

/**
 * 内部目录不是「所有点目录」：`.img` 是用户的图片库，必须可读写；
 * `.trash` 是换源留下的旧文件，任何 HTTP 读写入口都不该进去。
 */
describe('内部目录边界', () => {
	it('.data 与 .trash 都算内部目录，.img 不算', () => {
		expect(isInternalDirPath('/media/.data/library.json')).toBe(true);
		expect(isInternalDirPath('/media/.trash/episodes/a.mp4')).toBe(true);
		expect(isInternalDirPath('/media/.TRASH/episodes/a.mp4')).toBe(true);
		expect(isInternalDirPath('/media/某动画/.img/cover.jpg')).toBe(false);
		expect(isInternalDirPath('/media/某动画/.trashcan/a.mp4')).toBe(false);
	});

	it('.trash 既不可写也不可读（读按不存在处理）', () => {
		const trashed = path.join('D:', 'media', '.trash', 'episodes', '20261208201500-第 01 集.mp4');
		try {
			assertUserWritablePath(trashed);
			throw new Error('应当抛出 403');
		} catch (error) {
			expect((error as { code?: number }).code).toBe(403);
		}
		try {
			assertUserReadablePath(trashed);
			throw new Error('应当抛出 404');
		} catch (error) {
			expect((error as { code?: number }).code).toBe(404);
		}
		// `.img` 里的图片仍然可读：它是用户内容
		expect(() => assertUserReadablePath(path.join('D:', 'media', '某动画', '.img', 'cover.jpg'))).not.toThrow();
	});
});

describe('库文件位置', () => {
	const root = path.resolve(os.tmpdir(), `anime-video-library-paths-${process.pid}`);
	const libraryFile = libraryFileOf(root);

	afterAll(async () => {
		await fs.rm(root, { recursive: true, force: true });
	});

	it('两个同名文件是两份数据：白名单在应用数据目录，库文件在库根 .data 下', async () => {
		await fs.mkdir(path.join(root, DATA_DIR_NAME), { recursive: true });
		await fs.writeFile(libraryFile, '{}', 'utf-8');
		// 库文件不会被 `isDataDirPath` 之外的白名单判断误认为系列目录
		expect(await fs.readFile(libraryFile, 'utf-8')).toBe('{}');
		expect(isDataDirPath(libraryFile)).toBe(true);
	});
});

describe('库内目录名字的唯一来源', () => {
	it('paths.ts 的再导出与 shared 常量一致', () => {
		expect(DATA_DIR_NAME).toBe(SHARED_DATA_DIR);
		expect(TRASH_DIR_NAME).toBe(SHARED_TRASH_DIR);
	});

	it('图片引用前缀始终是目录名加斜杠', () => {
		expect(IMAGE_DIR_NAME.startsWith('.')).toBe(true);
		expect(IMAGE_REFERENCE_PREFIX).toBe(`${IMAGE_DIR_NAME}/`);
	});
});
