import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import { afterAll, describe, expect, it } from 'vitest';
import {
	DATA_DIR_NAME,
	LIBRARY_FILE_NAME,
	assertUserReadablePath,
	assertUserWritablePath,
	dataDirOf,
	isDataDirPath,
	libraryFileOf,
} from '~server/src/library/paths';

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
