import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Series } from '~server/data/series';
import { LibraryRoot } from '~server/data/library';
import { createSeries } from '~server/src/library/create';
import { trashEpisodesDirOf } from '~server/src/library/paths';
import { replaceEpisodeFromSeasonFile } from '~server/src/upload/replace';

/**
 * 用季目录里已有的文件换源。
 *
 * 场景：用户在蜜柑抽屉里点「迅雷下载」，下载器把文件丢进季目录，扫描只会在详情页
 * 「多出一集」——旧集还在，两份文件并存。这个入口把新文件指定成那一集的片源：
 * 旧文件进回收站、id 迁移、标题/排序/类型跟着搬。
 *
 * 用临时库跑真实文件操作：换源的核心是 rename 与 id 迁移，纯单测替不掉。
 */

/** 最小可识别的 mp4 头（`ftyp` 在偏移 4）：`detectVideoContainer` 走 file-type */
const MP4 = Buffer.concat([
	Buffer.from([0x00, 0x00, 0x00, 0x18]),
	Buffer.from('ftypmp42'),
	Buffer.from([0x00, 0x00, 0x00, 0x00]),
	Buffer.from('mp42isom'),
]);
const logs: string[] = [];
const log = (message: string) => logs.push(message);

let root = '';
let dataDir = '';
let counter = 0;

beforeAll(async () => {
	// 数据文件必须落在临时目录：`Series` 的写盘是防抖的，落到服务目录里的
	// `test.video.json` 会与别的库测试互相踩（Windows 上表现为 rename EPERM）
	dataDir = await fs.mkdtemp(path.join(os.tmpdir(), `anime-replace-local-data-${process.pid}-`));
	process.env.ANIME_VIDEO_DATA_DIR = dataDir;
	root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), `anime-replace-local-${process.pid}-`)));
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

/** 建一个季，并按需要写入若干「已下载」文件（名字保持下载器给的原样） */
async function makeSeason(files: string[]) {
	counter++;
	const result = await createSeries(
		{ rootIndex: 0, directoryName: `季内换源${counter}`, season: { directoryName: '第 1 季', subjectIds: [] } },
		() => {},
	);
	const seasonId = await result.season.id;
	const seriesId = result.series.id;
	const season = await Series.getSeasonById(seasonId);
	for (const file of files) {
		await fs.writeFile(path.join(season.getDirectory(), file), MP4);
	}
	await Series.updateSeries(seriesId);
	const episodes = await season.episodes;
	return { seasonId, seriesId, season, episodes };
}

describe('用季内已有文件换源', () => {
	it('旧文件进回收站、id 迁移、标题与排序跟着搬', async () => {
		logs.length = 0;
		const oldName = '[TV版&无修版] 学生会也有洞！ - EP10 [简／繁].mp4';
		const newName = '[Nekomoe kissaten][Seitokai ni mo Ana wa Aru!][10][1080p][JPSC].mp4';
		// 第三集用来验证排序：只剩一集时「保持原位置」永远成立，看不出来
		const thirdName = '[ANi] 学生会也有洞 - 11.mp4';
		const { seasonId, seriesId, season, episodes } = await makeSeason([oldName, newName, thirdName]);
		const oldEpisode = episodes.find((item) => item.getEpisodeName() === oldName)!;
		const newEpisode = episodes.find((item) => item.getEpisodeName() === newName)!;
		const oldId = await oldEpisode.id;
		// 旧片源在列表里的位置：换源是「同一集换了片源」，不该跑到末尾去
		const oldIndex = episodes.findIndex((item) => item.getEpisodeName() === oldName);
		await oldEpisode.updateTitle('自定义标题');
		await oldEpisode.updateKind('special');

		const result = await replaceEpisodeFromSeasonFile({ seasonId, episodeId: oldId, fileName: newName }, log);

		// 旧文件不删，进回收站；新文件留在原处（不为了改个名字多搬一次）
		const dir = season.getDirectory();
		expect((await fs.readdir(dir)).sort()).toEqual([newName, thirdName].sort());
		const trashed = await fs.readdir(trashEpisodesDirOf(root));
		expect(trashed.some((name) => name.endsWith(oldName))).toBe(true);

		// 同一个文件名 → 集 id 不变；映射把旧 id 指过来，播放记录不断
		expect(result.replace?.oldEpisodeId).toBe(oldId);
		expect(await newEpisode.id).toBe(result.replace?.episode.id);
		expect(result.replace?.idMapPatch.episodes).toEqual({ [oldId]: await newEpisode.id });
		expect(result.replace?.trashed).toBe(true);

		// 标题与特别篇标记是用户改过的，换源不该丢
		const refreshed = await Series.getEpisodeById(result.replace!.episode.id);
		expect(await refreshed.title).toBe('自定义标题');
		expect(await refreshed.kind).toBe('special');
		// 旧行已随文件消失：季里只剩新片源那一集 + 没被动过的第三集
		const after = await (await Series.getSeasonById(seasonId)).episodes;
		expect(after).toHaveLength(2);
		expect(after.map((item) => item.getEpisodeName()).sort()).toEqual([newName, thirdName].sort());
		// 位置跟着旧集走；集数变少时收缩到新的末尾，而不是被扫描排到最前面
		expect(after.findIndex((item) => item.getEpisodeName() === newName)).toBe(Math.min(oldIndex, after.length - 1));
		void seriesId;
	});

	it('选自己换自己会被拒：那会把这一集的片源搬进回收站', async () => {
		const name = '[ANi] 学生会也有洞 - 10.mp4';
		const { seasonId, episodes } = await makeSeason([name]);
		const episodeId = await episodes[0]!.id;

		await expect(replaceEpisodeFromSeasonFile({ seasonId, episodeId, fileName: name }, log)).rejects.toMatchObject({
			body: expect.stringContaining('就是这一集自己的文件'),
		});
	});

	it('路径分隔符与点开头的名字按「不合法」拒，理由要能对上', async () => {
		const name = '[ANi] 学生会也有洞 - 09.mp4';
		const { seasonId, episodes } = await makeSeason([name]);
		const episodeId = await episodes[0]!.id;

		for (const fileName of ['../外面.mp4', '子目录/另一集.mp4', '.hidden.mp4']) {
			await expect(replaceEpisodeFromSeasonFile({ seasonId, episodeId, fileName }, log)).rejects.toMatchObject({
				body: expect.stringContaining('文件名不合法'),
			});
		}
	});

	it('不存在的文件与非视频扩展名分别给不同理由', async () => {
		const name = '[ANi] 学生会也有洞 - 09.mp4';
		const { seasonId, season, episodes } = await makeSeason([name]);
		const episodeId = await episodes[0]!.id;
		// 真的放一个 .txt 进去：存在的文件才会走到扩展名判断
		await fs.writeFile(path.join(season.getDirectory(), '说明.txt'), '这里是说明');

		await expect(
			replaceEpisodeFromSeasonFile({ seasonId, episodeId, fileName: '不存在.mp4' }, log),
		).rejects.toMatchObject({ body: expect.stringContaining('找不到该文件') });

		await expect(
			replaceEpisodeFromSeasonFile({ seasonId, episodeId, fileName: '说明.txt' }, log),
		).rejects.toMatchObject({ body: expect.stringContaining('不支持的扩展名') });
	});
});
