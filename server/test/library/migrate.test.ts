import { isUndefined } from '@wang-yige/utils';
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { runMigration, fileTimestamp, applyDataDirFromArgv } from '../../../scripts/migrate-library';
import {
	backupDirOf,
	idMapFileOf,
	legacyLibraryFileOf,
	libraryFileOf,
	MIGRATION_REPORT_NAME,
} from '~server/src/library/paths';

const roots: string[] = [];

function md5(value: string) {
	return createHash('md5').update(value).digest('hex');
}

async function makeRoot(name: string) {
	const root = path.join(os.tmpdir(), `anime-video-migrate-${process.pid}-${name}`);
	await fs.rm(root, { recursive: true, force: true });
	await fs.mkdir(root, { recursive: true });
	roots.push(root);
	return root;
}

interface LegacyOptions {
	series: Array<{
		name: string;
		seasons: string[];
		mergedIds?: string[];
		mergedSeasonOrder?: string[];
		mergedImageOrder?: string[];
		images?: string[];
	}>;
}

/** 造一个 v1 库：id 都是绝对路径 md5，图片引用是文件名，图序是绝对路径 */
async function writeLegacy(root: string, options: LegacyOptions) {
	const series = [];
	const byName = new Map<string, { seriesId: string; seasonIds: string[]; episodeIds: string[] }>();
	for (const item of options.series) {
		const seriesPath = path.join(root, item.name);
		const seriesId = md5(seriesPath);
		const seasonIds: string[] = [];
		const episodeIds: string[] = [];
		const seasons = [];
		for (const seasonName of item.seasons) {
			const seasonPath = path.join(seriesPath, seasonName);
			const seasonId = md5(seasonPath);
			const episodePath = path.join(seasonPath, '01.mkv');
			const episodeId = md5(episodePath);
			seasonIds.push(seasonId);
			episodeIds.push(episodeId);
			seasons.push({
				id: seasonId,
				sort: seasonIds.length,
				path: seasonName,
				title: seasonName,
				episodes: [{ id: episodeId, sort: 1, path: '01.mkv', extension: '.mkv', title: '01', kind: 'main' }],
			});
		}
		byName.set(item.name, { seriesId, seasonIds, episodeIds });
		series.push({
			id: seriesId,
			path: seriesPath,
			name: item.name,
			title: item.name,
			images: (item.images ?? []).map((image, index) => ({ path: image, sort: index + 1 })),
			description: '',
			date: [2024, 4],
			types: [1],
			status: 3,
			mergedIds: item.mergedIds ?? [],
			mergedSeasonOrder: item.mergedSeasonOrder ?? [],
			mergedImageOrder: (item.mergedImageOrder ?? []).map((image) => path.join(seriesPath, image)),
			seasons,
		});
	}
	await fs.writeFile(legacyLibraryFileOf(root), JSON.stringify(series), 'utf-8');
	return byName;
}

beforeEach(async () => {
	await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

afterAll(async () => {
	await Promise.all(roots.map((root) => fs.rm(root, { recursive: true, force: true })));
});

describe('库迁移脚本', () => {
	it('dry-run 只打印计划，不改任何文件', async () => {
		const root = await makeRoot('dry');
		await writeLegacy(root, { series: [{ name: '某动画', seasons: ['第一季'] }] });
		const before = await fs.readFile(legacyLibraryFileOf(root));

		const result = await runMigration({
			roots: [root],
			stage: 'data',
			apply: false,
			yes: false,
			skipEmpty: false,
			json: false,
			skipStopCheck: true,
		});

		expect(result.applied).toBe(false);
		expect(await fs.readFile(legacyLibraryFileOf(root))).toEqual(before);
		await expect(fs.access(libraryFileOf(root))).rejects.toThrow();
	});

	it('--data-dir 在运行时加载前解析：分开写与等号写法都生效', () => {
		const previous = process.env.ANIME_VIDEO_DATA_DIR;
		try {
			delete process.env.ANIME_VIDEO_DATA_DIR;
			applyDataDirFromArgv(['--stage', 'data', '--data-dir', 'C:/tmp/迁移目录']);
			expect(process.env.ANIME_VIDEO_DATA_DIR).toBe(path.resolve('C:/tmp/迁移目录'));

			applyDataDirFromArgv(['--data-dir=D:/另一套']);
			expect(process.env.ANIME_VIDEO_DATA_DIR).toBe(path.resolve('D:/另一套'));

			// 没给 --data-dir 时不能把已有值清掉
			applyDataDirFromArgv(['--stage', 'data']);
			expect(process.env.ANIME_VIDEO_DATA_DIR).toBe(path.resolve('D:/另一套'));
		} finally {
			if (isUndefined(previous)) {
				delete process.env.ANIME_VIDEO_DATA_DIR;
			} else {
				process.env.ANIME_VIDEO_DATA_DIR = previous;
			}
		}
	});

	it('早期 rootPath 记录与缺少 path 的记录都能迁移', async () => {
		const root = await makeRoot('legacy-path');
		await writeLegacy(root, {
			series: [
				{ name: '早期字段', seasons: ['第一季'] },
				{ name: '无路径字段', seasons: ['正片'] },
			],
		});
		const file = legacyLibraryFileOf(root);
		const raw = JSON.parse(await fs.readFile(file, 'utf-8'));
		// 第一条是字段改名前的存量：只有 rootPath；第二条两个字段都没有，只能按目录名派生
		raw[0].rootPath = raw[0].path;
		delete raw[0].path;
		delete raw[1].path;
		await fs.writeFile(file, JSON.stringify(raw), 'utf-8');

		const result = await runMigration({
			roots: [root],
			stage: 'data',
			apply: true,
			yes: true,
			skipEmpty: false,
			json: false,
			skipStopCheck: true,
		});

		expect(result.applied).toBe(true);
		const library = JSON.parse(await fs.readFile(libraryFileOf(root), 'utf-8'));
		expect(library.series.map((item: { name: string }) => item.name)).toEqual(['早期字段', '无路径字段']);
		for (const item of library.series) {
			expect(item.id).toBe(md5(`${library.idPrefix}/${item.name}`));
		}
	});

	it('两个库全局一次迁移：id 重算、跨库引用与图序键都正确', async () => {
		const rootA = await makeRoot('a');
		const rootB = await makeRoot('b');
		// 先把 B 的 id 算出来给 A 引用（v1 跨库合并）
		const seriesBPath = path.join(rootB, '系列 B');
		const seriesBId = md5(seriesBPath);

		const idsA = await writeLegacy(rootA, {
			series: [
				{
					name: '某动画',
					seasons: ['第一季', '第二季'],
					mergedIds: [seriesBId],
					mergedSeasonOrder: [],
					mergedImageOrder: ['cover.png'],
					images: ['cover.png'],
				},
			],
		});
		await writeLegacy(rootB, { series: [{ name: '系列 B', seasons: ['第一季'] }] });

		await runMigration({
			roots: [rootA, rootB],
			stage: 'data',
			apply: true,
			yes: true,
			skipEmpty: false,
			json: false,
			skipStopCheck: true,
		});

		const libraryA = JSON.parse(await fs.readFile(libraryFileOf(rootA), 'utf-8'));
		const libraryB = JSON.parse(await fs.readFile(libraryFileOf(rootB), 'utf-8'));
		expect(libraryA.version).toBe(2);
		expect(libraryA.idPrefix).toMatch(/^[a-f0-9]{12}$/);
		expect(libraryA.idPrefix).not.toBe(libraryB.idPrefix);

		const series = libraryA.series[0];
		expect(series.id).toBe(md5(`${libraryA.idPrefix}/某动画`));
		expect(series.path).toBeUndefined();
		expect(series.description).toBe('');
		expect(series.date).toEqual([2024, 4]);
		// 跨库引用映射到 B 的新 id
		const seriesBNew = md5(`${libraryB.idPrefix}/系列 B`);
		expect(series.mergedIds).toEqual([seriesBNew]);
		// 图序键：前缀 + 系列名 + 旧引用名（images 阶段才会变成 .img/）
		expect(series.mergedImageOrder).toEqual([`${libraryA.idPrefix}/某动画/cover.png`]);
		expect(series.seasons[0].id).toBe(md5(`${libraryA.idPrefix}/某动画/第一季`));
		expect(series.seasons[0].episodes[0].id).toBe(md5(`${libraryA.idPrefix}/某动画/第一季/01.mkv`));

		// 旧文件删除、备份与映射、报告都在 .data 下
		await expect(fs.access(legacyLibraryFileOf(rootA))).rejects.toThrow();
		const backups = await fs.readdir(backupDirOf(rootA));
		expect(backups.some((name) => name.startsWith('video.json.v1.'))).toBe(true);
		const idmap = JSON.parse(await fs.readFile(idMapFileOf(rootA), 'utf-8'));
		expect(idmap.series[idsA.get('某动画')!.seriesId]).toBe(series.id);
		expect(idmap.seasons[idsA.get('某动画')!.seasonIds[0]!]).toBe(series.seasons[0].id);
		const report = JSON.parse(
			await fs.readFile(path.join(path.dirname(libraryFileOf(rootA)), MIGRATION_REPORT_NAME), 'utf-8'),
		);
		expect(Array.isArray(report)).toBe(true);
		expect(report.at(-1).series).toBe(1);
	});

	it('重复执行幂等：已 v2 的库全部跳过，不再生成备份', async () => {
		const root = await makeRoot('idempotent');
		await writeLegacy(root, { series: [{ name: '某动画', seasons: ['第一季'] }] });
		await runMigration({
			roots: [root],
			stage: 'data',
			apply: true,
			yes: true,
			skipEmpty: false,
			json: false,
			skipStopCheck: true,
		});
		const backupsBefore = await fs.readdir(backupDirOf(root));

		const second = await runMigration({
			roots: [root],
			stage: 'data',
			apply: true,
			yes: true,
			skipEmpty: false,
			json: false,
			skipStopCheck: true,
		});
		expect(second.applied).toBe(false);
		expect(await fs.readdir(backupDirOf(root))).toEqual(backupsBefore);
	});

	it('缺库文件且未加 --skip-empty 时拒绝执行', async () => {
		const root = await makeRoot('empty');
		await expect(
			runMigration({
				roots: [root],
				stage: 'data',
				apply: false,
				yes: false,
				skipEmpty: false,
				json: false,
				skipStopCheck: true,
			}),
		).rejects.toThrow('--skip-empty');
	});

	it('images 阶段把根目录图片搬进 .img 并改写引用与图序键', async () => {
		const root = await makeRoot('images');
		const seriesDirectory = path.join(root, '某动画');
		await fs.mkdir(path.join(seriesDirectory, '第一季'), { recursive: true });
		await fs.writeFile(path.join(seriesDirectory, '第一季', '01.mkv'), '');
		await fs.writeFile(path.join(seriesDirectory, 'cover.png'), 'cover');
		await writeLegacy(root, {
			series: [
				{
					name: '某动画',
					seasons: ['第一季'],
					images: ['cover.png'],
					mergedImageOrder: ['cover.png'],
				},
			],
		});
		await runMigration({
			roots: [root],
			stage: 'data',
			apply: true,
			yes: true,
			skipEmpty: false,
			json: false,
			skipStopCheck: true,
		});
		const prepared = JSON.parse(await fs.readFile(libraryFileOf(root), 'utf-8'));

		await runMigration({
			roots: [root],
			stage: 'images',
			apply: true,
			yes: true,
			skipEmpty: false,
			json: false,
			skipStopCheck: true,
		});

		await expect(fs.access(path.join(seriesDirectory, 'cover.png'))).rejects.toThrow();
		expect(await fs.readFile(path.join(seriesDirectory, '.img', 'cover.png'), 'utf-8')).toBe('cover');
		const library = JSON.parse(await fs.readFile(libraryFileOf(root), 'utf-8'));
		expect(library.series[0].images).toEqual([{ path: '.img/cover.png', sort: 1 }]);
		expect(library.series[0].mergedImageOrder).toEqual([`${prepared.idPrefix}/某动画/.img/cover.png`]);
		// 备份保留：图片阶段失败可整份回退
		const backups = await fs.readdir(backupDirOf(root));
		expect(backups.some((name) => name.startsWith('library.image-migrate.'))).toBe(true);
	});

	it('images 阶段 dry-run 不移动任何文件', async () => {
		const root = await makeRoot('images-dry');
		const seriesDirectory = path.join(root, '某动画');
		await fs.mkdir(path.join(seriesDirectory, '第一季'), { recursive: true });
		await fs.writeFile(path.join(seriesDirectory, 'cover.png'), 'cover');
		await writeLegacy(root, { series: [{ name: '某动画', seasons: ['第一季'], images: ['cover.png'] }] });
		await runMigration({
			roots: [root],
			stage: 'data',
			apply: true,
			yes: true,
			skipEmpty: false,
			json: false,
			skipStopCheck: true,
		});
		const libraryBefore = await fs.readFile(libraryFileOf(root), 'utf-8');

		await runMigration({
			roots: [root],
			stage: 'images',
			apply: false,
			yes: false,
			skipEmpty: false,
			json: false,
			skipStopCheck: true,
		});

		// 旧实现这里会把 cover.png 真搬进 .img（dry-run 只该打印计划）
		expect(await fs.readFile(path.join(seriesDirectory, 'cover.png'), 'utf-8')).toBe('cover');
		await expect(fs.access(path.join(seriesDirectory, '.img'))).rejects.toThrow();
		expect(await fs.readFile(libraryFileOf(root), 'utf-8')).toBe(libraryBefore);
	});

	it('images 阶段改写成员系列的图序键（跨系列混排的绝对路径）', async () => {
		const root = await makeRoot('images-merged');
		const mainDirectory = path.join(root, '主系列');
		const memberDirectory = path.join(root, '成员系列');
		for (const directory of [mainDirectory, memberDirectory]) {
			await fs.mkdir(path.join(directory, '第一季'), { recursive: true });
			await fs.writeFile(path.join(directory, 'cover.png'), path.basename(directory));
		}
		const mainId = md5(mainDirectory);
		const memberId = md5(memberDirectory);
		await writeLegacy(root, {
			series: [
				{
					name: '主系列',
					seasons: ['第一季'],
					images: ['cover.png'],
					mergedIds: [memberId],
					// v1 的图序是跨系列绝对路径：主系列在前、成员在后
					mergedImageOrder: ['cover.png', '../成员系列/cover.png'],
				},
				{ name: '成员系列', seasons: ['第一季'], images: ['cover.png'] },
			],
		});
		await runMigration({
			roots: [root],
			stage: 'data',
			apply: true,
			yes: true,
			skipEmpty: false,
			json: false,
			skipStopCheck: true,
		});
		const prepared = JSON.parse(await fs.readFile(libraryFileOf(root), 'utf-8'));
		const prefix = prepared.idPrefix;
		// 成员图片按「成员系列」编码，而不是被主系列目录的 `..` 丢弃
		expect(prepared.series.find((item: any) => item.id === md5(`${prefix}/主系列`)).mergedImageOrder).toEqual([
			`${prefix}/主系列/cover.png`,
			`${prefix}/成员系列/cover.png`,
		]);

		await runMigration({
			roots: [root],
			stage: 'images',
			apply: true,
			yes: true,
			skipEmpty: false,
			json: false,
			skipStopCheck: true,
		});
		const library = JSON.parse(await fs.readFile(libraryFileOf(root), 'utf-8'));
		const main = library.series.find((item: any) => item.id === md5(`${prefix}/主系列`));
		expect(main.mergedImageOrder).toEqual([`${prefix}/主系列/.img/cover.png`, `${prefix}/成员系列/.img/cover.png`]);
		expect(await fs.readFile(path.join(memberDirectory, '.img', 'cover.png'), 'utf-8')).toBe('成员系列');
		expect(mainId).not.toBe(memberId);
	});

	it('images 阶段同名文件：同内容去重、不同内容加序号', async () => {
		const root = await makeRoot('images-collision');
		const seriesDirectory = path.join(root, '某动画');
		await fs.mkdir(path.join(seriesDirectory, '第一季'), { recursive: true });
		await fs.mkdir(path.join(seriesDirectory, '.img'), { recursive: true });
		// .img 里已有同内容的一份（上次迁移中段），以及一张同名的不同内容图
		await fs.writeFile(path.join(seriesDirectory, '.img', 'same.png'), 'same');
		await fs.writeFile(path.join(seriesDirectory, 'same.png'), 'same');
		await fs.writeFile(path.join(seriesDirectory, '.img', 'diff.png'), 'new');
		await fs.writeFile(path.join(seriesDirectory, 'diff.png'), 'old');
		await writeLegacy(root, {
			series: [
				{
					name: '某动画',
					seasons: ['第一季'],
					images: ['same.png', 'diff.png'],
				},
			],
		});
		await runMigration({
			roots: [root],
			stage: 'data',
			apply: true,
			yes: true,
			skipEmpty: false,
			json: false,
			skipStopCheck: true,
		});

		await runMigration({
			roots: [root],
			stage: 'images',
			apply: true,
			yes: true,
			skipEmpty: false,
			json: false,
			skipStopCheck: true,
		});

		const library = JSON.parse(await fs.readFile(libraryFileOf(root), 'utf-8'));
		// 同内容：引用指向已有的 .img/same.png，源文件被删除，不产生 -2 副本
		expect(library.series[0].images).toEqual([
			{ path: '.img/same.png', sort: 1 },
			{ path: '.img/diff-2.png', sort: 2 },
		]);
		await expect(fs.access(path.join(seriesDirectory, 'same.png'))).rejects.toThrow();
		expect(await fs.readFile(path.join(seriesDirectory, '.img', 'diff.png'), 'utf-8')).toBe('new');
		expect(await fs.readFile(path.join(seriesDirectory, '.img', 'diff-2.png'), 'utf-8')).toBe('old');
	});

	it('时间戳不含 Windows 不允许的冒号', () => {
		expect(fileTimestamp(new Date('2026-12-06T19:00:05'))).toBe('2026-12-06T19-00-05');
	});
});
