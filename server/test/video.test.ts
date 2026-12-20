import type Koa from 'koa';
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, it, expect } from 'vitest';
import { Series } from '~server/data/series';
import { Season } from '~server/data/season';
import { Episode } from '~server/data/episode';
import { Data } from '~server/data/data';
import { LibraryRoot } from '~server/data/library';
import { SeasonController } from '~server/controller/SeasonController';
import { EpisodeController } from '~server/controller/EpisodeController';
import { SeriesController } from '~server/controller/SeriesController';
import { applyChangeSet } from '~server/src/integrations/bangumi/sync';
import { seriesMainSeasonSchema } from '~server/src/schema/series-fields';
import { NotFoundError } from '~server/src/error/notFound';
import { getDataDirectory } from '~server/src/utils/user-data-dir';

const SERVER = __APP_CONFIG__.server;
const DATA_FILE = SERVER.videoConfigPrefix + SERVER.dataFile;
const LIBRARY_FILE = 'library.json';

describe('Video Data Config', () => {
	const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), './videos');
	// 目录白名单仍在应用数据目录；库文件在 `<库根>/.data/library.json`，两者同名不同物。
	const configPath = path.join(getDataDirectory(), DATA_FILE);
	const dataDir = path.join(dir, '.data');
	const dataPath = path.join(dataDir, LIBRARY_FILE);

	/** 旧格式夹具与上次运行留下的库文件都会被启动断言拒绝，运行前先清干净 */
	async function resetLibraryFixture() {
		// 先等在途写盘结束并丢弃内存快照，再删目录：反序会让后台写盘撞到已删除的路径。
		await LibraryRoot.reset();
		await fs.rm(dataDir, { recursive: true, force: true });
		await fs.rm(path.join(dir, DATA_FILE), { force: true });
		await Series.clearCache();
	}

	/**
	 * 设置白名单并加载库文件。
	 *
	 * 生产上「加载」发生在启动与 `dir` 命令里，扫描路径只读已加载实例（未加载会直接抛错）；
	 * 用例要模拟这条时序，否则 `new Series()` 会因「库尚未加载」失败。
	 */
	async function setDirectories(...directories: string[]) {
		await Series.setDirectories(...directories);
		await LibraryRoot.loadAll(directories);
	}

	/**
	 * 控制器的假 Koa 上下文：只喂 `params` / `request.body`，并截住 `ctx.Success()` 的返回值。
	 */
	function controllerContext(body: unknown, params: Record<string, string>) {
		let value: Record<string, unknown> = {};
		const ctx = {
			params,
			request: { body },
			log: { info: () => {} },
			Success: (input: unknown) => {
				value = input as Record<string, unknown>;
				return input;
			},
		} as unknown as Koa.Context;
		return { ctx, read: () => value };
	}

	// 夹具中的 mp4 占位文件和「第一季」目录都不会进 git（`*.mp4` 被忽略、目录无法单独跟踪），
	// 这里在用例开始前补齐，结束后只清理本次新建的部分，保证干净检出也能跑通。
	const seasonFixtureDirectory = path.join(dir, '视频1', '第一季');
	const seasonFixtures = ['1.mp4', '2.mp4', '3.mp4'].map((name) => path.join(seasonFixtureDirectory, name));
	const createdFixtures: string[] = [];
	let createdDirectory = false;

	// 系列图片必须放在 `.img/`：扫描不再登记系列根目录下的图片。
	// 仓库里跟踪的 `1.webp` / `2.jpg` 留在原处（避免改夹具历史），这里复制一份进图片库。
	const seriesDirectory = path.join(dir, '视频1');
	const imageDirectory = path.join(seriesDirectory, '.img');
	const imageFixtures = ['1.webp', '2.jpg'].map((name) => path.join(imageDirectory, name));
	let createdImageDirectory = false;

	beforeAll(async () => {
		await resetLibraryFixture();
		try {
			await fs.access(seasonFixtureDirectory);
		} catch {
			await fs.mkdir(seasonFixtureDirectory, { recursive: true });
			createdDirectory = true;
		}
		for (const file of seasonFixtures) {
			try {
				await fs.access(file);
			} catch {
				await fs.writeFile(file, '');
				createdFixtures.push(file);
			}
		}
		try {
			await fs.access(imageDirectory);
		} catch {
			await fs.mkdir(imageDirectory, { recursive: true });
			createdImageDirectory = true;
		}
		for (const name of ['1.webp', '2.jpg']) {
			const target = path.join(imageDirectory, name);
			try {
				await fs.access(target);
			} catch {
				await fs.copyFile(path.join(seriesDirectory, name), target);
				createdFixtures.push(target);
			}
		}
	});

	afterAll(async () => {
		await Promise.all(createdFixtures.map((file) => fs.rm(file, { force: true })));
		if (createdDirectory) {
			// 目录非空时删除会失败，说明另有内容残留，保留现场即可（`rm` 删目录需要 recursive）。
			await fs.rmdir(seasonFixtureDirectory).catch(() => {});
		}
		if (createdImageDirectory) {
			await fs.rm(imageDirectory, { recursive: true, force: true }).catch(() => {});
		}
		await resetLibraryFixture();
	});

	/** 库文件里只存相对路径与 id；id 由「库前缀 + 库内相对路径」决定 */
	function expectId(relativePath: string) {
		const library = LibraryRoot.get(dir);
		return createHash('md5').update(`${library.idPrefix}/${relativePath}`).digest('hex');
	}

	/** `mergedImageOrder` 的存储形式是图序键 `<idPrefix>/<库内相对路径>`，不是绝对路径 */
	function imageOrderKey(absolutePath: string) {
		const library = LibraryRoot.get(dir);
		const relative = path.relative(library.root, absolutePath).split(path.sep).join('/');
		return `${library.idPrefix}/${relative}`;
	}

	/** 配置里 `images[].path` 存的是相对**系列**目录的引用名（`.img/x.jpg`） */
	function imageRef(absolutePath: string) {
		return path.relative(path.join(dir, '视频1'), absolutePath).split(path.sep).join('/');
	}

	async function getJsonFIle() {
		const data = JSON.parse(await fs.readFile(dataPath, 'utf-8'));
		// v2 库文件是 `{ version, idPrefix, series }`；用例只关心 series 部分。
		return data.series;
	}

	it('Should set video directory', async () => {
		try {
			await fs.access(configPath);
			await fs.unlink(configPath);
		} catch (error) {}
		await setDirectories(dir);
		const directories = await Series.getDirectories();
		expect(directories).toEqual([dir]);
		expect(await Series.isAllowedDirectory(`${dir}-outside`)).toBe(false);
	});

	it('Should recover the latest valid data from a temporary file', async () => {
		const tempPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data-recovery.test.video.json');
		const tempFilePath = `${tempPath}.tmp`;
		try {
			await fs.writeFile(tempPath, JSON.stringify({ value: 'current' }));
			await fs.writeFile(tempFilePath, JSON.stringify({ value: 'stale' }));
			const data = new Data(tempPath, { value: 'default' });
			expect(await data.read()).toEqual({ value: 'stale' });
			expect(await fs.readFile(tempPath, 'utf-8')).toBe(JSON.stringify({ value: 'stale' }));
			await expect(fs.access(tempFilePath)).rejects.toThrow();
		} finally {
			await Promise.all([fs.rm(tempPath, { force: true }), fs.rm(tempFilePath, { force: true })]);
		}
	});

	it('Should discard an invalid orphan temporary file and restore defaults', async () => {
		const tempPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data-invalid-tmp.test.video.json');
		const tempFilePath = `${tempPath}.tmp`;
		try {
			await fs.writeFile(tempFilePath, '{invalid json');
			const data = new Data(tempPath, { value: 'default' });
			expect(await data.read()).toEqual({ value: 'default' });
			expect(await fs.readFile(tempPath, 'utf-8')).toBe(JSON.stringify({ value: 'default' }));
			await expect(fs.access(tempFilePath)).rejects.toThrow();
		} finally {
			await Promise.all([fs.rm(tempPath, { force: true }), fs.rm(tempFilePath, { force: true })]);
		}
	});

	it('Should preserve the data file when the temporary file is invalid', async () => {
		const tempPath = path.join(
			path.dirname(fileURLToPath(import.meta.url)),
			'data-invalid-tmp-preserve.test.video.json',
		);
		const tempFilePath = `${tempPath}.tmp`;
		try {
			await fs.writeFile(tempPath, JSON.stringify({ value: 'current' }));
			await fs.writeFile(tempFilePath, '{invalid json');
			const data = new Data(tempPath, { value: 'default' });
			expect(await data.read()).toEqual({ value: 'current' });
			expect(await fs.readFile(tempPath, 'utf-8')).toBe(JSON.stringify({ value: 'current' }));
			await expect(fs.access(tempFilePath)).rejects.toThrow();
		} finally {
			await Promise.all([fs.rm(tempPath, { force: true }), fs.rm(tempFilePath, { force: true })]);
		}
	});

	it('Should persist concurrent changes', async () => {
		const tempPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data-concurrent.test.video.json');
		try {
			const data = new Data(tempPath, { value: 0 });
			const content = await data.read();
			content.value = 1;
			const firstSave = data.save();
			content.value = 2;
			const secondSave = data.save();
			await Promise.all([firstSave, secondSave]);
			expect(JSON.parse(await fs.readFile(tempPath, 'utf-8'))).toEqual({ value: 2 });
		} finally {
			await Promise.all([fs.rm(tempPath, { force: true }), fs.rm(`${tempPath}.tmp`, { force: true })]);
		}
	});

	it('Should persist concurrent changes through flush', async () => {
		const tempPath = path.join(
			path.dirname(fileURLToPath(import.meta.url)),
			'data-flush-concurrent.test.video.json',
		);
		try {
			const data = new Data(tempPath, { value: 0 });
			const content = await data.read();
			content.value = 1;
			const firstFlush = data.flush();
			content.value = 2;
			const secondFlush = data.flush();
			await Promise.all([firstFlush, secondFlush]);
			expect(JSON.parse(await fs.readFile(tempPath, 'utf-8'))).toEqual({ value: 2 });
			// 已是干净状态时再次 flush 立即完成，不额外写盘。
			await data.flush();
		} finally {
			await Promise.all([fs.rm(tempPath, { force: true }), fs.rm(`${tempPath}.tmp`, { force: true })]);
		}
	});

	it('Should operate data file correctly', async () => {
		// 针对 /data/data.ts 进行测试
		const testFilePath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data.test.video.json');
		try {
			await fs.access(testFilePath);
			await fs.unlink(testFilePath);
		} catch (error) {}

		try {
			const defaultContent = {
				name: 'test',
				value: 0,
				array: [] as string[],
				object: {} as Record<string, string>,
			};
			const data = new Data(testFilePath, defaultContent);

			const content = await data.read();
			expect(content).toEqual(defaultContent);
			expect(content.name).toBe('test');
			expect(content.value).toBe(0);
			expect(content.array).toEqual([]);
			expect(content.object).toEqual({});

			content.name = 'test2';
			content.value = 1;
			content.array.push('test3');
			content.object['test4'] = 'test5';
			await data.save();

			expect(content).toEqual({
				name: 'test2',
				value: 1,
				array: ['test3'],
				object: { test4: 'test5' },
			});
			expect(content.name).toBe('test2');
			expect(content.value).toBe(1);
			expect(content.array).toEqual(['test3']);
			expect(content.object).toEqual({ test4: 'test5' });

			const fileContent = await fs.readFile(testFilePath, 'utf-8');
			expect(JSON.parse(fileContent)).toEqual(content);
		} catch (error) {
			throw error;
		} finally {
			try {
				await fs.unlink(testFilePath);
			} catch (error) {}
		}
	});

	it('Should handle video data correctly', async () => {
		const originImagePath1 = path.join(imageDirectory, '1.webp');
		const originImagePath2 = path.join(imageDirectory, '2.jpg');
		// 新增图片（同样放进 `.img`：扫描不再登记系列根目录下的图片）
		const testImagePath1 = path.join(imageDirectory, '测试.png');
		const testImagePath2 = path.join(imageDirectory, '测试2.png');

		try {
			await fs.unlink(testImagePath1);
			await fs.unlink(testImagePath2);
		} catch (error) {}

		// 删除整个 `.data` 而不是只删库文件：只剩 `.initialized` 会被判定为「误删」并拒绝加载。
		await resetLibraryFixture();

		try {
			await setDirectories(dir);
			const allSeries = await Series.getAllSeries();

			const series = allSeries[0];
			expect(await series.id).toBe(expectId('视频1'));
			expect(await series.path).toBe(path.join(dir, '视频1'));
			expect(await series.name).toBe('视频1');
			expect(await series.title).toBe('视频1');
			// 扫描不自动登记图片：绑定必须是显式的，否则「未引用」状态永远不存在
			expect(await series.images).toEqual([]);
			expect(await series.description).toBe('');
			expect(await series.date).toEqual([]);
			expect(await series.types).toEqual([]);
			expect(await series.status).toBe(0);

			// 更新系列信息
			await series.updateTitle('测试视频标题');
			await series.updateDescription('测试视频描述');
			await series.updateDate(2026, 1);
			await series.updateTypes([1, 2]);
			await series.updateStatus(1);
			await series.waitDataSave();
			const dataSeries = await getJsonFIle();
			expect(dataSeries[0].title).toBe('测试视频标题');
			expect(dataSeries[0].description).toBe('测试视频描述');
			expect(dataSeries[0].date).toEqual([2026, 1]);
			expect(dataSeries[0].types).toEqual([1, 2]);
			expect(dataSeries[0].status).toBe(1);

			// 类型追加与移除：追加是幂等的，重复提交同一批类型不会写出重复项。
			await series.addTypes([2, 3]);
			expect(await series.types).toEqual([1, 2, 3]);
			await series.addTypes([3, 3]);
			expect(await series.types).toEqual([1, 2, 3]);
			await series.removeTypes([3]);
			expect(await series.types).toEqual([1, 2]);

			// 标题传空（含纯空白）表示恢复默认标题，即系列目录名。
			await series.updateTitle('   ');
			expect(await series.title).toBe('视频1');
			await series.updateTitle('测试视频标题');

			// 测试系列图片
			await fs.writeFile(testImagePath1, '');
			await fs.writeFile(testImagePath2, '');
			await series.addImages(['.img/1.webp', '.img/2.jpg', '.img/测试.png', '.img/测试2.png']);
			await series.waitDataSave();
			const dataWithImage1 = await getJsonFIle();
			expect(await series.images).toEqual([originImagePath1, originImagePath2, testImagePath1, testImagePath2]);
			// 落库只存引用名（`.img/x.jpg`），不能被截成 basename
			expect(dataWithImage1[0].images).toEqual([
				{ path: '.img/1.webp', sort: 1 },
				{ path: '.img/2.jpg', sort: 2 },
				{ path: '.img/测试.png', sort: 3 },
				{ path: '.img/测试2.png', sort: 4 },
			]);
			// 追加接口幂等：重复提交已存在的引用（含同一批次内的重复项）不新增记录
			await series.addImages(['.img/测试.png', '.img/测试.png']);
			await series.waitDataSave();
			const dataWithImageAgain = await getJsonFIle();
			expect(dataWithImageAgain[0].images).toEqual(dataWithImage1[0].images);

			await fs.unlink(testImagePath2);
			await series.removeImages(['.img/测试2.png']);
			await series.waitDataSave();
			const dataWithImage2 = await getJsonFIle();
			expect(dataWithImage2[0].images).toEqual([
				{ path: '.img/1.webp', sort: 1 },
				{ path: '.img/2.jpg', sort: 2 },
				{ path: '.img/测试.png', sort: 3 },
			]);
			await series.updateImages(['.img/测试.png', '.img/2.jpg', '.img/1.webp']);
			await series.waitDataSave();
			const dataWithImage3 = await getJsonFIle();
			expect(dataWithImage3[0].images).toEqual([
				{ path: '.img/测试.png', sort: 1 },
				{ path: '.img/2.jpg', sort: 2 },
				{ path: '.img/1.webp', sort: 3 },
			]);
			// 配置数组顺序与 sort 不一致时（历史数据），移除图片仍按 sort 重编号，
			// 否则剩余图片的展示顺序会退化成配置文件里的数组顺序。
			const configWithImages = await series.getConfig();
			configWithImages.images.reverse();
			await series.removeImages(['.img/测试.png']);
			expect(configWithImages.images).toEqual([
				{ path: '.img/2.jpg', sort: 1 },
				{ path: '.img/1.webp', sort: 2 },
			]);
			await fs.unlink(testImagePath1);
			await series.waitDataSave();

			const season1 = new Season('第一季', series);
			// `.img` 是点目录，不能被扫描成季
			expect((await series.seasons).map((item) => item.getSeasonName())).not.toContain('.img');
			// 移动到第 3 位会被夹到末位：第一季 sort 2，第二季 sort 1。
			await season1.updateSort(3);
			await series.waitDataSave();
			const season2 = new Season('第二季', series);
			const seasons = await series.seasons;
			await series.waitDataSave();
			// 季列表按 sort 升序返回，第一季被移动到末位后顺序为 [第二季, 第一季]。
			expect(await Promise.all(seasons.map((item) => item.id))).toEqual([await season2.id, await season1.id]);
			const season = seasons[1]!;
			expect(await season.id).toBe(await season1.id);
			expect(await season.id).toBe(expectId('视频1/第一季'));
			expect(await season.path).toBe(path.join(dir, '视频1', '第一季'));
			expect(await season.sort).toBe(2);
			expect(await season2.sort).toBe(1);
			expect(await season.title).toBe('第一季');
			// 同一系列的排序更新会串行执行，并使用前一个任务完成后的最新位置。
			await Promise.all([season1.updateSort(1), season2.updateSort(2)]);
			expect(await season1.sort).toBe(1);
			expect(await season2.sort).toBe(2);
			// 测试文件内容更新
			await season.updateTitle('测试第一季');
			await series.waitDataSave();
			const dataSeason = await getJsonFIle();
			const expectSeasonId = await season.id;
			expect(dataSeason[0].seasons.find((item: any) => item.id === expectSeasonId)?.title).toBe('测试第一季');

			// 季标题为空时恢复默认标题，即季目录名。
			await season.updateTitle('');
			expect(await season.title).toBe('第一季');
			await season.updateTitle('测试第一季');

			const episode1 = new Episode('1.mp4', season);
			const episode3 = new Episode('3.mp4', season);
			// 移动到第 2 位：1.mp4 sort 2，2.mp4 sort 1。
			await episode1.updateSort(2);
			const episode2 = new Episode('2.mp4', season);
			const episodes = await season.episodes;
			// 剧集列表同样按 sort 升序返回，顺序为 [2.mp4, 1.mp4, 3.mp4]。
			expect(await Promise.all(episodes.map((item) => item.id))).toEqual([
				await episode2.id,
				await episode1.id,
				await episode3.id,
			]);
			const episode = episodes[1]!;
			expect(await episode.id).toBe(await episode1.id);
			expect(await episode.id).toBe(expectId('视频1/第一季/1.mp4'));
			expect(await episode.path).toBe(path.join(dir, '视频1', '第一季', '1.mp4'));
			expect(await episode.sort).toBe(2);
			expect(await episode2.sort).toBe(1);
			expect(await episode.title).toBe('1');
			// 历史配置没有 kind，读取时按正片补齐
			expect(await episode.kind).toBe('main');
			// DTO 出口由字段表派生，键集合与顺序必须与接口契约一致。
			const episodeDetail = await episode.getValue();
			expect(Object.keys(episodeDetail)).toEqual([
				'id',
				'sort',
				'episodeNumber',
				'episodeNumberEnd',
				'path',
				'extension',
				'title',
				'kind',
				'sourceId',
			]);
			const seasonDetail = await season.getValue();
			expect(Object.keys(seasonDetail)).toEqual([
				'id',
				'sort',
				'path',
				'title',
				'description',
				'date',
				'types',
				'status',
				'images',
				'subjectIds',
				'asEntry',
				'hostSeasonId',
				'seriesId',
				// 空集占位：DTO 里排在集之前，前端据此把占位插进列表
				'slots',
				'episodes',
			]);
			expect(Object.keys(seasonDetail.episodes[0]!)).toEqual([
				'id',
				'sort',
				'episodeNumber',
				'episodeNumberEnd',
				'path',
				'extension',
				'title',
				'kind',
				'sourceId',
			]);
			const seriesSummary = await series.getValueOmitSeasons();
			expect(Object.keys(seriesSummary)).toEqual([
				'id',
				'path',
				'name',
				'title',
				'images',
				'description',
				'date',
				'types',
				'mainSeasonId',
				'mergedIds',
				'mergedSeasonOrder',
				'mergedImageOrder',
				'status',
			]);
			const seriesDetail = await series.getValue();
			expect(Object.keys(seriesDetail)).toEqual([
				'id',
				'path',
				'name',
				'title',
				'images',
				'description',
				'date',
				'types',
				'mainSeasonId',
				'mergedIds',
				'mergedSeasonOrder',
				'mergedImageOrder',
				'status',
				'seasons',
			]);

			// DTO 必须输出派生后的值，而不是配置文件里的原始结构：
			// 图片是排序后的绝对路径数组，季/集 path 是绝对路径。
			// 这里断言类型与取值而不只是键集合，否则「图片退化成 { path, sort } 对象」不会被发现。
			expect(seriesDetail.images).toEqual(await series.images);
			expect(seriesSummary.images).toEqual(await series.images);
			expect(seriesDetail.images.every((image) => typeof image === 'string' && path.isAbsolute(image))).toBe(
				true,
			);
			expect(seasonDetail.path).toBe(await season.path);
			expect(path.isAbsolute(seasonDetail.path)).toBe(true);
			expect(episodeDetail.path).toBe(await episode.path);
			expect(path.isAbsolute(episodeDetail.path)).toBe(true);
			// 同一季中的剧集排序遵循相同的并发一致性约束。
			await Promise.all([episode1.updateSort(1), episode2.updateSort(2)]);
			expect(await episode1.sort).toBe(1);
			expect(await episode2.sort).toBe(2);

			// 整体重写排序：传入的 id 顺序就是最终顺序，内部重编号 1..N；
			// 未列出的集追加在末尾，不会因为调用方漏传而从顺序里消失。
			await season.rewriteEpisodeOrder([await episode3.id, await episode1.id]);
			expect(await episode3.sort).toBe(1);
			expect(await episode1.sort).toBe(2);
			expect(await episode2.sort).toBe(3);
			const rewrittenEpisodes = await season.episodes;
			expect(await Promise.all(rewrittenEpisodes.map((item) => item.id))).toEqual([
				await episode3.id,
				await episode1.id,
				await episode2.id,
			]);
			// 落库值与内存顺序必须一致，否则刷新页面会回到旧顺序。
			await series.waitDataSave();
			const dataRewritten = await getJsonFIle();
			const rewrittenSeasonData = dataRewritten[0].seasons.find((item: any) => item.id === expectSeasonId);
			expect(
				rewrittenSeasonData?.episodes
					.slice()
					.sort((a: any, b: any) => a.sort - b.sort)
					.map((item: any) => [item.path, item.sort]),
			).toEqual([
				['3.mp4', 1],
				['1.mp4', 2],
				['2.mp4', 3],
			]);

			// 非法入参整次拒绝：重复 id、不属于本季的 id 都抛错，且不产生半截写入。
			await expect(season.rewriteEpisodeOrder([await episode1.id, await episode1.id])).rejects.toThrow(/重复/);
			await expect(season.rewriteEpisodeOrder(['not-exist'])).rejects.toThrow(/不属于/);
			expect(await episode3.sort).toBe(1);
			expect(await episode1.sort).toBe(2);
			expect(await episode2.sort).toBe(3);

			// 恢复到文件名顺序，后续断言按 1、2、3 推导。
			await season.rewriteEpisodeOrder([await episode1.id, await episode2.id, await episode3.id]);
			expect(await episode1.sort).toBe(1);
			expect(await episode2.sort).toBe(2);
			expect(await episode3.sort).toBe(3);
			// 新集数插入旧顺序：只有被设置的那一集拿到数字，其余集不补数字，只按位置显示季内序号。
			await season.updateEpisodeNumbers(new Map([[await episode3.id, 1.5]]));
			expect(await Promise.all((await season.episodes).map((item) => item.id))).toEqual([
				await episode1.id,
				await episode3.id,
				await episode2.id,
			]);
			expect(await episode1.episodeNumber).toBeUndefined();
			expect(await episode2.episodeNumber).toBeUndefined();
			expect(await episode3.episodeNumber).toBe(1.5);
			await series.waitDataSave();
			const numberedData = await getJsonFIle();
			const numberedSeason = numberedData[0].seasons.find((item: any) => item.id === expectSeasonId);
			const thirdEpisodeId = await episode3.id;
			expect(numberedSeason?.episodes.find((item: any) => item.id === thirdEpisodeId)?.episodeNumber).toBe(1.5);
			await expect(season.updateEpisodeNumbers(new Map([[await episode3.id, -0.5]]))).rejects.toThrow(/无效/);
			await expect(season.updateEpisodeNumbers(new Map([['unknown', 5]]))).rejects.toThrow(/不属于/);
			await season.updateEpisodeNumbers(new Map([[await episode3.id, null]]));
			expect(await episode3.episodeNumber).toBeUndefined();
			await season.rewriteEpisodeOrder([await episode1.id, await episode2.id, await episode3.id]);
			// 测试文件内容更新
			await episode.updateTitle('测试1');
			await series.waitDataSave();
			const dataEpisode = await getJsonFIle();
			const expectEpisodeId = await episode.id;
			const seasonData = dataEpisode[0].seasons.find((item: any) => item.id === expectSeasonId);
			expect(seasonData?.episodes.find((item: any) => item.id === expectEpisodeId)?.title).toBe('测试1');

			// 集标题为空时恢复默认标题，即文件名去掉扩展名。
			await episode.updateTitle('  ');
			expect(await episode.title).toBe('1');
			await episode.updateTitle('测试1');

			// 非视频文件不能被错误地登记为剧集，新增的视频文件则必须能被扫描到。
			const temporaryVideoPath = path.join(dir, '视频1', '第一季', 'temporary.webm');
			const nonVideoPath = path.join(dir, '视频1', '第一季', 'metadata.txt');
			await Promise.all([fs.writeFile(temporaryVideoPath, ''), fs.writeFile(nonVideoPath, '')]);
			await Series.updateSeries(await series.id);
			expect(await series.images).toEqual([originImagePath2, originImagePath1]);
			const episodesWithTemporaryVideo = await Episode.getAllEpisodes(season);
			const temporaryEpisode = episodesWithTemporaryVideo.find(
				(item) => item.getEpisodeName() === path.basename(temporaryVideoPath),
			);
			expect(temporaryEpisode).toBeDefined();
			expect(
				episodesWithTemporaryVideo.some((item) => item.getEpisodeName() === path.basename(nonVideoPath)),
			).toBe(false);

			// 刷新会对账静态缓存；已删除的视频不能再通过旧 ID 被取回。
			const temporaryEpisodeId = await temporaryEpisode!.id;
			await fs.unlink(temporaryVideoPath);
			await Series.updateSeries(await series.id);
			await expect(Series.getEpisodeById(temporaryEpisodeId)).rejects.toThrow();
			await fs.unlink(nonVideoPath);
		} catch (error) {
			throw error;
		} finally {
			// 逐个 force 删除，不用 `unlink` 串联：文件可能已被前面的断言移走，`unlink` 抛 ENOENT 会
			// 中断后面的清理，上次失败留下的 `temporary.webm` 就会让下一次跑出「多出一集」的假失败
			await Promise.allSettled([
				fs.rm(testImagePath1, { force: true }),
				fs.rm(testImagePath2, { force: true }),
				fs.rm(path.join(dir, '视频1', '第一季', 'temporary.webm'), { force: true }),
				fs.rm(path.join(dir, '视频1', '第一季', 'metadata.txt'), { force: true }),
			]);
		}
	});

	it('Should ignore series-root images and not auto-register .img files', async () => {
		const seriesName = '刷新图片测试';
		const seriesDirectory = path.join(dir, seriesName);
		const imageDirectory = path.join(seriesDirectory, '.img');
		const imagePath = path.join(imageDirectory, 'cover.png');

		try {
			await fs.rm(seriesDirectory, { recursive: true, force: true });
			await fs.mkdir(imageDirectory, { recursive: true });
			await fs.writeFile(path.join(seriesDirectory, 'root.png'), '');
			await Series.clearCache();
			await setDirectories(dir);

			const series = (await Series.getAllSeries()).find((item) => item.getSeriesName() === seriesName)!;
			// 系列根目录下的图片直接忽略
			expect(await series.images).toEqual([]);

			// `.img` 里的文件不会自动变成引用：未绑定状态必须存在，选择器才能区分已绑定与未绑定
			await fs.writeFile(imagePath, '');
			await Series.updateSeries(await series.id);
			expect(await series.images).toEqual([]);

			// 图片库列表能看到未引用文件，但引用仍要显式添加
			const library = await series.getImageLibrary();
			expect(library.map((item) => [item.name, item.usedBySeries])).toEqual([['.img/cover.png', false]]);
			await series.addImages(['.img/cover.png']);
			await series.waitDataSave();

			expect(await series.images).toEqual([imagePath]);
			const data = await getJsonFIle();
			const seriesId = await series.id;
			expect(data.find((item: any) => item.id === seriesId)?.images).toEqual([
				{ path: '.img/cover.png', sort: 1 },
			]);
		} finally {
			await fs.rm(seriesDirectory, { recursive: true, force: true });
			await Series.updateSeries();
			await Series.clearCache();
		}
	});

	it('Should merge and detach series', async () => {
		const memberName = '合并成员';
		const memberDirectory = path.join(dir, memberName);

		try {
			await fs.rm(memberDirectory, { recursive: true, force: true });
			await fs.mkdir(path.join(memberDirectory, '第一季'), { recursive: true });
			await fs.writeFile(path.join(memberDirectory, '第一季', '1.mp4'), '');
			await Series.clearCache();
			await setDirectories(dir);

			const all = await Series.getAllSeries(true);
			const main = all.find((item) => item.getSeriesName() === '视频1')!;
			const member = all.find((item) => item.getSeriesName() === memberName)!;
			const mainId = await main.id;
			const memberId = await member.id;

			// 合并后关系只记录在主系列上，被合并系列不保存反向引用。
			await Series.mergeSeries(memberId, mainId);
			expect(await main.mergedIds).toEqual([memberId]);
			expect(await member.mergedIds).toEqual([]);

			const merged = await getJsonFIle();
			expect(merged.find((item: any) => item.id === mainId)?.mergedIds).toEqual([memberId]);
			expect(merged.find((item: any) => item.id === memberId)?.mergedIds).toEqual([]);

			// 已属于某个组的系列不能再被合并，也不能作为主系列接收新的合并。
			await expect(Series.mergeSeries(memberId, mainId)).rejects.toThrow('已属于其它合并组');
			await expect(Series.mergeSeries(mainId, memberId)).rejects.toThrow('已被合并');
			await expect(Series.mergeSeries(mainId, mainId)).rejects.toThrow('不能将系列合并到自身');

			// 脱离只改主系列。
			await Series.detachSeries(mainId, memberId);
			expect(await main.mergedIds).toEqual([]);
			await expect(Series.detachSeries(mainId, memberId)).rejects.toThrow('不在此合并组中');

			// 合并后成员目录被删除，重新扫描时悬空成员必须被清理，
			// 否则详情页会去请求一个已经不存在的系列。
			await Series.mergeSeries(memberId, mainId);
			await fs.rm(memberDirectory, { recursive: true, force: true });
			await Series.updateSeries();
			const pruned = await getJsonFIle();
			expect(pruned.find((item: any) => item.id === mainId)?.mergedIds).toEqual([]);
		} finally {
			await fs.rm(memberDirectory, { recursive: true, force: true });
			// 移除目录后重新扫描，规范化会清理掉指向已删除系列的悬空成员 id。
			await Series.updateSeries();
			await Series.clearCache();
		}
	});

	it('Should use a merged member season as the main season', async () => {
		const memberName = '跨系列主季成员';
		const memberDirectory = path.join(dir, memberName);

		try {
			await fs.rm(memberDirectory, { recursive: true, force: true });
			await fs.mkdir(path.join(memberDirectory, '第二季'), { recursive: true });
			await fs.writeFile(path.join(memberDirectory, '第二季', '1.mp4'), '');
			await Series.clearCache();
			await setDirectories(dir);

			const all = await Series.getAllSeries(true);
			const main = all.find((item) => item.getSeriesName() === '视频1')!;
			const member = all.find((item) => item.getSeriesName() === memberName)!;
			const mainId = await main.id;
			const memberId = await member.id;
			await Series.mergeSeries(memberId, mainId);

			const memberSeason = (await member.seasons)[0]!;
			const memberSeasonId = await memberSeason.id;
			await memberSeason.updateProfile({
				description: '第二季简介',
				date: { year: 2024, month: 1 },
				status: 4,
				types: [],
			});

			// 指针指向合并成员的季：接口允许，投影把它当资料源
			const applied = controllerContext({ seasonId: memberSeasonId }, { seriesId: mainId });
			await new SeriesController().updateSeriesMainSeason(applied.ctx, mainId);
			expect(applied.read()).toMatchObject({ mainSeasonId: memberSeasonId, description: '第二季简介' });
			// 标题不参与投影：指向成员季也只改简介/日期/类型/状态，合并组仍用系列自身标题
			expect(applied.read().title).toBe((await main.getConfig()).title);
			expect(await main.date).toEqual([2024, 1]);
			expect(await main.status).toBe(4);

			// 系列端点的写入落到成员季自己的文件里，主系列的投影立即跟着变
			await new SeriesController().updateSeriesDescription(
				controllerContext({ description: '统一写成员季' }, { seriesId: mainId }).ctx,
				mainId,
			);
			expect(await memberSeason.description).toBe('统一写成员季');
			expect(await main.description).toBe('统一写成员季');
			expect(await member.description).not.toBe('统一写成员季');

			// 脱离合并：指针指向的季不再属于本组，投影必须立刻回到系列自身字段
			// （`mergedIds` 变化要让资料源重解析，否则刚写进成员季的资料会一直显示）
			await Series.detachSeries(mainId, memberId);
			expect(await main.description).toBe((await main.getConfig()).description);

			// 切回本系列的季：走同步 apply 的 series.mainSeasonId（用户在同一屏确认资料与主季）
			const ownSeason = (await main.seasons)[0]!;
			const switched = await applyChangeSet([main], { series: { mainSeasonId: await ownSeason.id } });
			expect(switched.series).toContain('mainSeasonId');
			expect(await main.mainSeasonId).toBe(await ownSeason.id);
			expect(await main.title).toBe((await main.getConfig()).title);
			expect(await main.description).not.toBe('统一写成员季');

			// 不属于这个合并组的季仍然拒绝，且校验发生在写入之前
			await expect(applyChangeSet([main], { series: { mainSeasonId: 'not-a-season' } })).rejects.toThrow('主季');
			await expect(main.setMainSeason('not-a-season')).rejects.toThrow('本系列或合并组');
		} finally {
			await fs.rm(memberDirectory, { recursive: true, force: true });
			await Series.updateSeries();
			await Series.clearCache();
		}
	});

	it('Should reorder seasons and images across the merged group', async () => {
		const memberName = '合并排序成员';
		const memberDirectory = path.join(dir, memberName);

		try {
			await fs.rm(memberDirectory, { recursive: true, force: true });
			await fs.mkdir(path.join(memberDirectory, '第一季'), { recursive: true });
			await fs.mkdir(path.join(memberDirectory, '.img'), { recursive: true });
			await fs.writeFile(path.join(memberDirectory, '第一季', '1.mp4'), '');
			await fs.writeFile(path.join(memberDirectory, '.img', '封面.png'), '');
			await Series.clearCache();
			await setDirectories(dir);

			const all = await Series.getAllSeries(true);
			const main = all.find((item) => item.getSeriesName() === '视频1')!;
			const member = all.find((item) => item.getSeriesName() === memberName)!;
			const mainId = await main.id;
			const memberId = await member.id;
			// 成员图集同样要显式绑定，扫描不会自动登记 `.img` 里的文件
			await member.addImages(['.img/封面.png']);
			await Series.mergeSeries(memberId, mainId);

			const mainIds = await Promise.all((await main.seasons).map((season) => season.id));
			const memberIds = await Promise.all((await member.seasons).map((season) => season.id));
			expect(mainIds.length).toBeGreaterThan(1);
			expect(memberIds).toHaveLength(1);

			// 跨系列交错：成员季排第一，随后是两个主系列季的倒序
			const target = [memberIds[0]!, mainIds[1]!, mainIds[0]!];
			expect(await main.rewriteMergedSeasonOrder(target)).toEqual(target);
			expect(await main.mergedSeasonOrder).toEqual(target);

			// 各系列按自己在全局顺序中的子序重编号，接口返回顺序与落库一致
			expect(await Promise.all((await main.seasons).map((season) => season.id))).toEqual([
				mainIds[1],
				mainIds[0],
			]);
			expect(await Promise.all((await main.seasons).map((season) => season.sort))).toEqual([1, 2]);
			expect(await Promise.all((await member.seasons).map((season) => season.sort))).toEqual([1]);

			await main.waitDataSave();
			const seasonData = await getJsonFIle();
			expect(seasonData.find((item: any) => item.id === mainId)?.mergedSeasonOrder).toEqual(target);

			// 漏传的季按默认顺序追加在末尾，不会丢季
			expect(await main.rewriteMergedSeasonOrder([memberIds[0]!])).toEqual([
				memberIds[0]!,
				mainIds[1]!,
				mainIds[0]!,
			]);

			// 不属于合并组与重复的 id 整次拒绝，不落半截数据
			await expect(main.rewriteMergedSeasonOrder(['not-exist'])).rejects.toThrow('不属于当前合并组');
			await expect(main.rewriteMergedSeasonOrder([mainIds[0]!, mainIds[0]!])).rejects.toThrow('重复');

			// 图片顺序同样是跨系列交错，元素为绝对路径
			const mainImages = await main.images;
			const memberImages = await member.images;
			expect(mainImages.length).toBeGreaterThan(1);
			expect(memberImages).toHaveLength(1);
			const mergedImages = [memberImages[0]!, mainImages[1]!, mainImages[0]!];
			expect(await main.updateMergedImageOrder(mergedImages)).toEqual(mergedImages);
			expect(await main.mergedImageOrder).toEqual(mergedImages);
			expect(await main.images).toEqual([mainImages[1], mainImages[0]]);

			await main.waitDataSave();
			const imageData = await getJsonFIle();
			expect(imageData.find((item: any) => item.id === mainId)?.mergedImageOrder).toEqual(
				mergedImages.map(imageOrderKey),
			);
			expect(imageData.find((item: any) => item.id === mainId)?.images).toEqual([
				{ path: imageRef(mainImages[1]!), sort: 1 },
				{ path: imageRef(mainImages[0]!), sort: 2 },
			]);

			// 不属于合并组或已被删除的路径直接跳过
			const ghost = path.join(dir, '不存在', 'ghost.png');
			expect(await main.updateMergedImageOrder([ghost, ...mergedImages])).toEqual(mergedImages);

			// 脱离后各系列自己的顺序必须等于它在合并视图里的子序：
			// 拖拽时已经把各系列的 sort 重编成子序，脱离不回滚任何一侧。
			const detachSeasonOrder = [mainIds[0]!, memberIds[0]!, mainIds[1]!];
			expect(await main.rewriteMergedSeasonOrder(detachSeasonOrder)).toEqual(detachSeasonOrder);
			const mergedMainSeasonOrder = await Promise.all((await main.seasons).map((season) => season.id));
			const mergedMemberSeasonOrder = await Promise.all((await member.seasons).map((season) => season.id));
			const detachImageOrder = [mainImages[0]!, memberImages[0]!, mainImages[1]!];
			expect(await main.updateMergedImageOrder(detachImageOrder)).toEqual(detachImageOrder);
			const mergedMainImageOrder = await main.images;
			const mergedMemberImageOrder = await member.images;

			await Series.detachSeries(mainId, memberId);
			// 主系列不再保留该成员的顺序记录，重新合并回来不会复活旧位置
			expect(await main.mergedSeasonOrder).not.toContain(memberIds[0]);
			expect(await main.mergedImageOrder).not.toContain(memberImages[0]);
			// 脱离后两边都保持合并时的子序，sort 仍是连续的 1..n
			expect(await Promise.all((await main.seasons).map((season) => season.id))).toEqual(mergedMainSeasonOrder);
			expect(await Promise.all((await member.seasons).map((season) => season.id))).toEqual(
				mergedMemberSeasonOrder,
			);
			expect(await Promise.all((await main.seasons).map((season) => season.sort))).toEqual(
				mergedMainSeasonOrder.map((_, index) => index + 1),
			);
			expect(await Promise.all((await member.seasons).map((season) => season.sort))).toEqual(
				mergedMemberSeasonOrder.map((_, index) => index + 1),
			);
			expect(await main.images).toEqual(mergedMainImageOrder);
			expect(await member.images).toEqual(mergedMemberImageOrder);
			// 落盘同样保持子序，刷新后不会退回默认顺序
			await Series.updateSeries();
			const refreshed = await Series.getAllSeries();
			const refreshedMain = refreshed.find((item) => item.getSeriesName() === '视频1')!;
			const refreshedMember = refreshed.find((item) => item.getSeriesName() === memberName)!;
			expect(await Promise.all((await refreshedMain.seasons).map((season) => season.id))).toEqual(
				mergedMainSeasonOrder,
			);
			expect(await Promise.all((await refreshedMember.seasons).map((season) => season.id))).toEqual(
				mergedMemberSeasonOrder,
			);
			expect(await refreshedMain.images).toEqual(mergedMainImageOrder);
			expect(await refreshedMember.images).toEqual(mergedMemberImageOrder);
		} finally {
			await fs.rm(memberDirectory, { recursive: true, force: true });
			await Series.updateSeries();
			await Series.clearCache();
		}
	});

	it('Should persist season profile, entry and index DTO', async () => {
		const all = await Series.getAllSeries();
		const series = all.find((item) => item.getSeriesName() === '视频1')!;
		const seasons = await series.seasons;
		const season = seasons[0]!;
		const seasonId = await season.id;

		// 资料：空标题回落季目录名，subjectIds 只留正整数且去重保序，日期写年月
		await season.updateProfile({
			title: '   ',
			description: '季简介',
			date: { year: 2025, month: 10 },
			types: [1, 3],
			status: 3,
			subjectIds: [12345, 12345, 0, -1],
		});
		expect(await season.title).toBe(season.getSeasonName());
		expect(await season.description).toBe('季简介');
		expect(await season.date).toEqual([2025, 10]);
		expect(await season.subjectIds).toEqual([12345]);
		// 绑定不会自动把季翻成独立条目：缺省派生只发生在读取层，写入后保持原值
		expect(await season.asEntry).toBe(false);
		expect(await season.seriesId).toBe(await series.id);

		await series.waitDataSave();
		const seriesId = await series.id;
		const saved = (await getJsonFIle()).find((item: any) => item.id === seriesId)!;
		const savedSeason = saved.seasons.find((item: any) => item.id === seasonId);
		expect(savedSeason.description).toBe('季简介');
		expect(savedSeason.date).toEqual([2025, 10]);
		expect(savedSeason.subjectIds).toEqual([12345]);
		// 配置里不出现绝对路径：季只存目录名，图集存引用
		expect(savedSeason.path).toBe(season.getSeasonName());
		expect(savedSeason.images).toEqual([]);

		// 日期传 null 表示清除
		await season.updateProfile({ date: null });
		expect(await season.date).toEqual([]);

		// 独立：忽略并清空挂靠
		await season.updateEntry(true, 'not-a-season');
		expect(await season.asEntry).toBe(true);
		expect(await season.hostSeasonId).toBe('');

		// 未独立：可以并入另一个独立季
		const other = seasons[1]!;
		await other.updateEntry(true, '');
		await season.updateEntry(false, await other.id);
		expect(await season.asEntry).toBe(false);
		expect(await season.hostSeasonId).toBe(await other.id);

		// 目标不是独立季 → 整次拒绝，不落半截数据
		await other.updateEntry(false, '');
		await expect(season.updateEntry(false, await other.id)).rejects.toThrow('未独立');
		expect(await season.hostSeasonId).toBe(await other.id);

		// 列表 DTO：季摘要带 seriesId / cover / imageCount，且不含 episodes
		const index = await series.getValueForIndex();
		expect(Object.keys(index)).toEqual([
			'id',
			'path',
			'name',
			'title',
			'images',
			'description',
			'date',
			'types',
			'mainSeasonId',
			'mergedIds',
			'mergedSeasonOrder',
			'mergedImageOrder',
			'status',
			'seasonEntries',
		]);
		const entry = index.seasonEntries.find((item) => item.id === seasonId)!;
		expect(Object.keys(entry)).toEqual([
			'id',
			'sort',
			'title',
			'description',
			'date',
			'types',
			'status',
			'subjectIds',
			'asEntry',
			'hostSeasonId',
			'seriesId',
			'seriesTitle',
			'cover',
			'imageCount',
		]);
		expect(entry.seriesId).toBe(await series.id);
		expect(entry.seriesTitle).toBe(await series.title);
		expect(entry.cover).toBe('');
		expect(entry.imageCount).toBe(0);
		expect('episodes' in entry).toBe(false);
	});

	it('Should write season images and unify order across series and seasons', async () => {
		const series = (await Series.getAllSeries()).find((item) => item.getSeriesName() === '视频1')!;
		const seasons = await series.seasons;
		const season = seasons[0]!;
		const seasonImagePath = path.join(series.getDirectory(), '.img', 'season.png');

		try {
			// 只接受 `.img/` 直接子文件；绝对路径、子目录、系列根目录引用一律无效
			expect(await series.filterImageRefs(['.img/1.webp', '.img/2.jpg'])).toEqual(['.img/1.webp', '.img/2.jpg']);
			expect(await series.filterImageRefs(['/abs/cover.png', '.img/sub/a.png', 'cover.jpg'])).toEqual([]);

			// 季图集用独立的一张，便于验证跨实体顺序
			await fs.writeFile(seasonImagePath, '');
			await season.updateImages(['.img/season.png']);
			expect(await season.images).toEqual([seasonImagePath]);

			// 非法引用整次拒绝：季图集不能静默丢项，否则面板里排好的顺序会少图
			await expect(season.updateImages(['.img/不存在.png'])).rejects.toThrow('不存在');
			await expect(season.updateImages(['cover.jpg'])).rejects.toThrow('不存在');
			expect(await season.images).toEqual([seasonImagePath]);

			// 统一图序：季图排最前，写回主系列 mergedImageOrder + 系列子序 + 季子序
			const seriesImages = await series.images;
			expect(seriesImages.length).toBeGreaterThan(1);
			const order = [seasonImagePath, seriesImages[1]!, seriesImages[0]!];
			expect(await series.updateImageOrder(order)).toEqual(order);
			await series.waitDataSave();

			const seriesId = await series.id;
			const seasonId = await season.id;
			const saved = (await getJsonFIle()).find((item: any) => item.id === seriesId)!;
			expect(saved.mergedImageOrder).toEqual(order.map(imageOrderKey));
			expect(saved.images).toEqual([
				{ path: imageRef(seriesImages[1]!), sort: 1 },
				{ path: imageRef(seriesImages[0]!), sort: 2 },
			]);
			// 漏掉这一步，季图拖到最前后离开详情页就会回到旧顺序
			expect(saved.seasons.find((item: any) => item.id === seasonId)?.images).toEqual([
				{ path: '.img/season.png', sort: 1 },
			]);

			// 空数组是合法的解绑
			await season.updateImages([]);
			expect(await season.images).toEqual([]);
		} finally {
			await fs.rm(seasonImagePath, { force: true });
			await season.waitDataSave();
		}
	});

	it('Should clear season status back to unset', async () => {
		const series = (await Series.getAllSeries()).find((item) => item.getSeriesName() === '视频1')!;
		const season = (await series.seasons)[0]!;
		const seasonId = await season.id;
		const seriesId = await series.id;

		await season.updateProfile({ status: 3 });
		expect(await season.status).toBe(3);

		// 0 是「未设置」：系列侧用 DELETE /series/:id/status，季资料用同一个字段表达清除
		await season.updateProfile({ status: 0 });
		expect(await season.status).toBe(0);
		await series.waitDataSave();

		const saved = (await getJsonFIle()).find((item: any) => item.id === seriesId)!;
		expect(saved.seasons.find((item: any) => item.id === seasonId)?.status).toBe(0);
	});

	it('Should keep a season image that shares the file with series images', async () => {
		const series = (await Series.getAllSeries()).find((item) => item.getSeriesName() === '视频1')!;
		const season = (await series.seasons)[0]!;
		const sharedRef = '.img/1.webp';
		const sharedPath = path.join(series.getDirectory(), '.img', '1.webp');

		await series.addImages([sharedRef]);
		await season.updateImages([sharedRef]);
		expect(await season.images).toEqual([sharedPath]);

		const seriesImages = await series.images;
		const order = [sharedPath, ...seriesImages.filter((image) => image !== sharedPath)];
		await series.updateImageOrder(order);
		await series.waitDataSave();

		// 统一图序按路径去重，但写子序必须保留每个实体自己的引用：
		// 系列与季同时引用一张图时，不能把季那侧写成空数组。
		expect(await season.images).toEqual([sharedPath]);
		const seriesId = await series.id;
		const seasonId = await season.id;
		const saved = (await getJsonFIle()).find((item: any) => item.id === seriesId)!;
		expect(saved.seasons.find((item: any) => item.id === seasonId)?.images).toEqual([{ path: sharedRef, sort: 1 }]);

		await season.updateImages([]);
		await series.waitDataSave();
	});

	it('Should drop detached member season images from merged order', async () => {
		const memberName = '合并季图成员';
		const memberDirectory = path.join(dir, memberName);

		try {
			await fs.rm(memberDirectory, { recursive: true, force: true });
			await fs.mkdir(path.join(memberDirectory, '第一季'), { recursive: true });
			await fs.mkdir(path.join(memberDirectory, '.img'), { recursive: true });
			await fs.writeFile(path.join(memberDirectory, '第一季', '1.mp4'), '');
			await fs.writeFile(path.join(memberDirectory, '.img', '季封面.png'), '');
			await Series.clearCache();
			await setDirectories(dir);

			const all = await Series.getAllSeries(true);
			const main = all.find((item) => item.getSeriesName() === '视频1')!;
			const member = all.find((item) => item.getSeriesName() === memberName)!;
			const memberSeason = (await member.seasons)[0]!;
			await memberSeason.updateImages(['.img/季封面.png']);
			const memberSeasonImage = path.join(member.getDirectory(), '.img', '季封面.png');
			expect(await memberSeason.images).toEqual([memberSeasonImage]);

			const mainId = await main.id;
			const memberId = await member.id;
			await Series.mergeSeries(memberId, mainId);
			await main.updateImageOrder([memberSeasonImage, ...(await main.images)]);
			expect(await main.mergedImageOrder).toContain(memberSeasonImage);

			// 脱离后主系列的可见图序里不能残留成员的季图（只清系列图会漏）
			await Series.detachSeries(mainId, memberId);
			expect(await main.mergedImageOrder).not.toContain(memberSeasonImage);
			// 脱离只改主系列，成员自己的图集保持原样
			expect(await memberSeason.images).toEqual([memberSeasonImage]);
		} finally {
			await fs.rm(memberDirectory, { recursive: true, force: true });
			await Series.updateSeries();
			await Series.clearCache();
		}
	});

	it('Should keep cross-library merge refs when a configured root is unavailable', async () => {
		const offlineRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'anime-offline-'));
		const prefix = 'abcdef123456';
		const memberName = '离线成员';
		const memberId = createHash('md5').update(`${prefix}/${memberName}`).digest('hex');
		const memberSeasonId = createHash('md5').update(`${prefix}/${memberName}/第一季`).digest('hex');

		try {
			await fs.mkdir(path.join(offlineRoot, memberName, '第一季'), { recursive: true });
			await fs.mkdir(path.join(offlineRoot, '.data'), { recursive: true });
			await fs.writeFile(path.join(offlineRoot, memberName, '第一季', '1.mp4'), '');
			await fs.writeFile(
				path.join(offlineRoot, '.data', 'library.json'),
				JSON.stringify({
					version: 2,
					idPrefix: prefix,
					series: [
						{
							id: memberId,
							name: memberName,
							title: memberName,
							description: '',
							date: [],
							types: [],
							status: 0,
							images: [],
							mergedIds: [],
							mergedSeasonOrder: [],
							mergedImageOrder: [],
							seasons: [
								{
									id: memberSeasonId,
									sort: 1,
									path: '第一季',
									title: '第一季',
									images: [],
									subjectIds: [],
									asEntry: false,
									hostSeasonId: '',
									episodes: [],
								},
							],
						},
					],
				}),
				'utf-8',
			);
			await setDirectories(dir, offlineRoot);

			const all = await Series.getAllSeries(true);
			const main = all.find((item) => item.getSeriesName() === '视频1')!;
			const member = all.find((item) => item.getSeriesName() === memberName)!;
			const mainId = await main.id;
			await Series.mergeSeries(memberId, mainId);
			expect(await main.mergedIds).toContain(memberId);

			// 模拟盘符离线 / 旧格式库加载失败：目录还在白名单里，但库实例没加载。
			// 扫描必须跳过它，且不能把「没扫到」当成「已删除」去清合并关系。
			await LibraryRoot.reset(offlineRoot);
			const scanned = await Series.getAllSeries(true);
			const mainAfter = scanned.find((item) => item.getSeriesName() === '视频1')!;
			expect(await mainAfter.mergedIds).toContain(memberId);

			const saved = JSON.parse(await fs.readFile(path.join(dir, '.data', 'library.json'), 'utf-8')) as {
				series: Array<{ id: string; mergedIds: string[] }>;
			};
			expect(saved.series.find((item) => item.id === mainId)?.mergedIds).toContain(memberId);
		} finally {
			await fs.rm(offlineRoot, { recursive: true, force: true });
			await Series.setDirectories(dir);
			await LibraryRoot.loadAll([dir]);
			await Series.updateSeries();
			await Series.clearCache();
		}
	});

	it('Should await detail DTO in season and episode controllers', async () => {
		const series = (await Series.getAllSeries()).find((item) => item.getSeriesName() === '视频1')!;
		const season = (await series.seasons)[0]!;
		const episode = (await season.episodes)[0]!;
		const seriesId = await series.id;
		const seasonId = await season.id;
		const episodeId = await episode.id;

		// 用最小 ctx 截获 Success 的实参：`getValue()` 是异步的，漏 await 时这里会拿到 Promise，
		// 真实响应就被序列化成 `{}`（前端季详情页与单集接口都会空）。
		const capture = (params: Record<string, string>) => {
			let value: unknown;
			const ctx = {
				params,
				Success: (input: unknown) => {
					value = input;
					return input;
				},
			} as unknown as Koa.Context;
			return { ctx, read: () => value };
		};

		const seasonResult = capture({ seasonId });
		await new SeasonController().getSeasonById(seasonResult.ctx, seasonId);
		expect(seasonResult.read()).not.toBeInstanceOf(Promise);
		expect(seasonResult.read()).toMatchObject({ id: seasonId, seriesId });

		const episodeResult = capture({ episodeId });
		await new EpisodeController().getEpisodeById(episodeResult.ctx, episodeId);
		expect(episodeResult.read()).not.toBeInstanceOf(Promise);
		expect(episodeResult.read()).toMatchObject({ id: episodeId });
	});

	it('Should project the main season profile onto series fields', async () => {
		const series = (await Series.getAllSeries()).find((item) => item.getSeriesName() === '视频1')!;
		const season = (await series.seasons)[0]!;
		const seasonId = await season.id;

		// 系列自有标题先固定下来，避免依赖前面用例留下的状态
		await series.updateTitle('系列自有标题');
		await series.clearMainSeason();
		const own = await series.getValueOmitSeasons();
		expect(await series.title).toBe('系列自有标题');

		// 「候选季必须已绑定条目」是接口层的产品约束，由 controller 用例覆盖；
		// 数据层允许指向未绑定的季（新建系列的首季就是这种情况）。
		await season.updateProfile({
			subjectIds: [4058],
			title: '官方第一季',
			description: '官方简介',
			date: { year: 2023, month: 9 },
			types: [1],
			status: 2,
		});
		await series.setMainSeason(seasonId);
		expect(await series.mainSeasonId).toBe(seasonId);
		// 标题不参与投影：季标题（「官方第一季」）不覆盖系列自有标题
		expect(await series.title).toBe('系列自有标题');
		expect(await series.description).toBe('官方简介');
		expect(await series.date).toEqual([2023, 9]);
		expect(await series.types).toEqual([1]);
		expect(await series.status).toBe(2);

		// 季写入必须让系列的投影缓存失效，否则详情页永远停在同步前的值
		await season.updateProfile({ description: '再改一次' });
		expect(await series.description).toBe('再改一次');
		// 改季标题同样只影响季自己
		await season.updateTitle('季标题再改一次');
		expect(await series.title).toBe('系列自有标题');

		// 删除主季等价于清空指针：系列恢复自身默认值，不需要任何迁移
		await series.clearMainSeason();
		expect(await series.mainSeasonId).toBe('');
		expect(await series.title).toBe('系列自有标题');
		expect(await series.description).toBe(own.description);
		expect(await series.date).toEqual(own.date);
		expect(await series.types).toEqual(own.types);
		expect(await series.status).toBe(own.status);

		// 复位夹具
		await series.updateTitle('');
		await season.updateProfile({
			subjectIds: [],
			description: '',
			date: null,
			types: [],
			status: 0,
		});
	});

	it('Should forward series field writes to the main season', async () => {
		const series = (await Series.getAllSeries()).find((item) => item.getSeriesName() === '视频1')!;
		const season = (await series.seasons)[0]!;
		const seasonId = await season.id;
		const seriesId = await series.id;

		// 没有主季：编辑写的是系列自身字段（老数据与还没绑条目的系列，编辑就是改源数据）
		await season.updateProfile({ subjectIds: [] });
		await series.clearMainSeason();
		const seasonTitleBefore = await season.title;
		await new SeriesController().updateSeriesTitle(
			controllerContext({ title: '直接改系列标题' }, { seriesId }).ctx,
			seriesId,
		);
		expect(await series.mainSeasonId).toBe('');
		expect(await series.title).toBe('直接改系列标题');
		// 季没有被写过：两条写路径互斥，不会出现「一处改了、另一处不知道」
		expect(await season.title).toBe(seasonTitleBefore);

		// 设为主季之后，标题仍然只写系列自身：标题与季标题互相独立
		// 切换端点要求候选季有四项资料之一，先补一条简介
		await season.updateProfile({ subjectIds: [4058], description: '主季自己的简介' });
		await series.setMainSeason(seasonId);
		const seasonTitleBeforeWrite = await season.title;
		const titleResult = controllerContext({ title: '通过系列端点写入' }, { seriesId });
		await new SeriesController().updateSeriesTitle(titleResult.ctx, seriesId);
		expect(titleResult.read()).toBe('通过系列端点写入');
		expect(await series.title).toBe('通过系列端点写入');
		// 主季存在也不改季标题：两个字段各有各的编辑入口
		expect(await season.title).toBe(seasonTitleBeforeWrite);

		// main-season 端点返回投影后的摘要，前端据此直接刷新页头
		const mainResult = controllerContext({ seasonId }, { seriesId });
		await new SeriesController().updateSeriesMainSeason(mainResult.ctx, seriesId);
		expect(mainResult.read()).toMatchObject({
			id: seriesId,
			mainSeasonId: seasonId,
			title: '通过系列端点写入',
		});

		// 切换端点要求候选季有资料可投影：四个字段清空后拒绝（绑定与否不再影响判定）
		await season.updateProfile({ title: '', description: '', date: null, types: [], status: 0 });
		await expect(
			new SeriesController().updateSeriesMainSeason(controllerContext({ seasonId }, { seriesId }).ctx, seriesId),
		).rejects.toThrow('资料');
		// 只清 subjectIds 不影响切换：季资料可以是手填的，不要求已绑定 Bangumi
		await season.updateProfile({ subjectIds: [], description: '某季自己的简介' });
		const unbound = controllerContext({ seasonId }, { seriesId });
		await new SeriesController().updateSeriesMainSeason(unbound.ctx, seriesId);
		expect(unbound.read()).toMatchObject({ mainSeasonId: seasonId, description: '某季自己的简介' });
		// 指向别的季同样拒绝
		await expect(series.setMainSeason('not-a-season')).rejects.toThrow('本系列');

		// 空 seasonId 由 schema 拦截（接口不提供「取消主季」）
		expect(seriesMainSeasonSchema.safeParse({ seasonId: '  ' }).success).toBe(false);

		await series.updateTitle('');
		await season.updateProfile({ subjectIds: [], title: '', description: '', date: null, types: [], status: 0 });
	});

	it('Should keep the library file free of absolute paths and ids consistent', async () => {
		const series = (await Series.getAllSeries())[0]!;
		await series.waitDataSave();
		const library = LibraryRoot.get(dir);
		const raw = JSON.parse(await fs.readFile(dataPath, 'utf-8')) as { series: any[] };

		// 「配置不含绝对路径」不变量：盘符、UNC、POSIX 根都不允许出现在库文件里
		const json = JSON.stringify(raw.series);
		expect(json).not.toMatch(/[A-Za-z]:[\\/]/);
		expect(json).not.toMatch(/"\\\\/);
		expect(json).not.toMatch(/"\//);

		for (const item of raw.series) {
			expect(item.path).toBeUndefined();
			expect(item.id).toBe(library.makeId(item.name));
			for (const image of item.images) {
				expect(image.path.startsWith('.img/')).toBe(true);
			}
			for (const season of item.seasons) {
				expect(season.id).toBe(library.makeId(item.name, season.path));
				for (const episode of season.episodes) {
					expect(episode.id).toBe(library.makeId(item.name, season.path, episode.path));
				}
			}
		}
	});

	it('Should map a missing video resource to a not-found error', async () => {
		await expect(Series.getSeriesById('not-found')).rejects.toBeInstanceOf(NotFoundError);
	});

	/**
	 * `PUT /data/series/:id/images/set` 传空数组 = 清空图集。
	 *
	 * `Series.updateImages()` 对空数组是「保持原配置」（过滤掉不存在引用后什么都不写），
	 * 控制器若直接转给它，接口会 200 但一个字都没落盘——前端乐观置空、刷新后旧图集回弹。
	 * 这里从控制器入口走一遍，断言的落库结果才是用户看到的那一份。
	 */
	it('Should clear every series image when set receives an empty list', async () => {
		const series = (await Series.getAllSeries()).find((item) => item.getSeriesName() === '视频1')!;
		const seriesId = await series.id;
		await series.updateImages(['.img/1.webp', '.img/2.jpg']);
		await series.waitDataSave();
		expect(await series.images).toHaveLength(2);

		const ctx = {
			params: { seriesId, operation: 'set' },
			request: { body: { images: [] } },
			log: { info: () => {} },
			Success: (input: unknown) => input,
		} as unknown as Koa.Context;
		await new SeriesController().updateSeriesImages(ctx, seriesId, 'set');

		// 断言磁盘上的库文件，而不是内存里的对象：这条用例要证明的正是「真的落盘了」
		const record = (await getJsonFIle()).find((item: { name: string }) => item.name === '视频1');
		expect(record.images).toEqual([]);

		// 收尾：把图集恢复成夹具的原样，避免影响同文件里依赖图片的后续用例
		await series.updateImages(['.img/1.webp', '.img/2.jpg']);
		await series.waitDataSave();
	});

	it('Should renumber episode sort contiguously after stale gaps on scan', async () => {
		await Series.clearCache();
		await setDirectories(dir);
		const series = (await Series.getAllSeries()).find((item) => item.getSeriesName() === '视频1')!;
		const season = (await series.seasons).find((item) => item.getSeasonName() === '第一季')!;
		const config = await season.getConfig();
		const episodes = await season.episodes;
		const expectedNames = episodes.map((episode) => episode.getEpisodeName());
		expect(expectedNames).toEqual(['1.mp4', '2.mp4', '3.mp4']);

		// 模拟历史遗留：旧文件被删/改名后剩下的集仍带着靠后的 sort（真实库里出现过 13..24），
		// 新文件会按 max + 1 继续追加。扫描应在清理完不存在条目后把 sort 重排为 1..N。
		for (const [index, name] of expectedNames.entries()) {
			const entry = config.episodes.find((item) => item.path === name)!;
			entry.sort = 13 + index;
		}
		const extraPath = path.join(dir, '视频1', '第一季', '4.mp4');
		await fs.writeFile(extraPath, '');
		try {
			const rescanned = await Episode.getAllEpisodes(season);
			expect(rescanned.map((episode) => episode.getEpisodeName())).toEqual([...expectedNames, '4.mp4']);
			expect(await Promise.all(rescanned.map((episode) => episode.sort))).toEqual([1, 2, 3, 4]);
			// 集号仍然是独立的「未设置」状态，排序规范化不会把位置序号写进集号
			expect(await Promise.all(rescanned.map((episode) => episode.episodeNumber))).toEqual([
				void 0,
				void 0,
				void 0,
				void 0,
			]);
			expect(
				config.episodes
					.slice()
					.sort((a, b) => a.sort - b.sort)
					.map((entry) => entry.sort),
			).toEqual([1, 2, 3, 4]);

			await series.waitDataSave();
			const seriesId = await series.id;
			const persisted = (await getJsonFIle()).find((item: { id: string }) => item.id === seriesId);
			const seasonId = await season.id;
			const persistedSeason = persisted.seasons.find((item: { id: string }) => item.id === seasonId);
			expect(
				persistedSeason.episodes
					.slice()
					.sort((a: { sort: number }, b: { sort: number }) => a.sort - b.sort)
					.map((entry: { path: string; sort: number }) => [entry.path, entry.sort]),
			).toEqual([
				['1.mp4', 1],
				['2.mp4', 2],
				['3.mp4', 3],
				['4.mp4', 4],
			]);
		} finally {
			await fs.rm(extraPath, { force: true });
			await Episode.getAllEpisodes(season);
			await series.waitDataSave();
		}
	});
});
