import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Episode } from '~server/data/episode';
import { LibraryRoot } from '~server/data/library';
import { Series } from '~server/data/series';
import { createSeries } from '~server/src/library/create';

/**
 * 合并集的区间标签落库。
 *
 * 一个文件装了连续几集时，起始集号与结束集号必须一起写：只写起始值，
 * 详情页就会从「第 1 集」直接跳到「第 4 集」。手动改集号是单值操作，
 * 区间要跟着清掉，否则会拼出「第 5-3 集」。
 */
describe('合并集的集号区间', () => {
	let root = '';

	beforeAll(async () => {
		// `realpath` 是必须的：Windows 的临时目录可能给 8.3 短名，白名单校验按长名比较
		root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), `anime-number-range-${process.pid}-`)));
		await Series.setDirectories(root);
		await LibraryRoot.loadAll([root]);
		await Series.clearCache();
	});

	afterAll(async () => {
		await LibraryRoot.reset();
		await Series.clearCache();
		await fs.rm(root, { recursive: true, force: true });
	});

	let counter = 0;
	/** 建一个带三个视频文件的季，返回季与按文件名顺序排好的集 id */
	async function makeSeason() {
		counter++;
		const result = await createSeries(
			{ rootIndex: 0, directoryName: `合并作品${counter}`, season: { directoryName: '第 1 季', subjectIds: [] } },
			() => {},
		);
		const seasonId = await result.season.id;
		const season = await Series.getSeasonById(seasonId);
		for (const name of ['01.mp4', '02.mp4', '03.mp4']) {
			await fs.writeFile(path.join(season.getDirectory(), name), Buffer.from([0, 0, 0]));
		}
		await Series.updateSeries(result.series.id);
		const episodes = await Episode.getAllEpisodes(season);
		return { seasonId, season, ids: await Promise.all(episodes.map((episode) => episode.id)) };
	}

	it('起始集号与结束集号一起落库', async () => {
		const { seasonId, season, ids } = await makeSeason();
		await season.updateEpisodeNumbers(
			new Map([
				[ids[0]!, 1],
				[ids[1]!, 4],
			]),
			new Map([[ids[0]!, 3]]),
		);
		await season.waitDataSave();

		const reloaded = await Episode.getAllEpisodes(await Series.getSeasonById(seasonId));
		const byNumber = new Map(
			await Promise.all(reloaded.map(async (episode) => [await episode.episodeNumber, episode] as const)),
		);
		expect(await byNumber.get(1)!.episodeNumberEnd).toBe(3);
		// 没有区间的集不写结束值
		expect(await byNumber.get(4)!.episodeNumberEnd).toBeUndefined();
	});

	it('手动改集号会清掉区间', async () => {
		const { season, ids } = await makeSeason();
		await season.updateEpisodeNumbers(new Map([[ids[0]!, 1]]), new Map([[ids[0]!, 3]]));
		await season.updateEpisodeNumbers(new Map([[ids[0]!, 2]]));
		await season.waitDataSave();

		const byId = new Map(
			await Promise.all((await season.episodes).map(async (item) => [await item.id, item] as const)),
		);
		const episode = byId.get(ids[0]!)!;
		expect(await episode.episodeNumber).toBe(2);
		expect(await episode.episodeNumberEnd).toBeUndefined();
	});

	it('插入集号不会给未设置集号的集补数字', async () => {
		const { season, ids } = await makeSeason();
		// 只有第 3 个文件拿到数字：插入 1.5 会把它排到最前，其余两集仍然没有集号
		await season.updateEpisodeNumbers(new Map([[ids[2]!, 1.5]]));
		await season.waitDataSave();

		const byId = new Map(
			await Promise.all((await season.episodes).map(async (item) => [await item.id, item] as const)),
		);
		expect(await byId.get(ids[2]!)!.episodeNumber).toBe(1.5);
		expect(await byId.get(ids[0]!)!.episodeNumber).toBeUndefined();
		expect(await byId.get(ids[1]!)!.episodeNumber).toBeUndefined();
	});

	it('结束值不大于起始值时按单集处理', async () => {
		const { season, ids } = await makeSeason();
		// 脏输入只能来自直接调数据层：接口层不接受区间，同步层会先判连续与大小
		await season.updateEpisodeNumbers(new Map([[ids[0]!, 4]]), new Map([[ids[0]!, 4]]));
		await season.waitDataSave();

		const byId = new Map(
			await Promise.all((await season.episodes).map(async (item) => [await item.id, item] as const)),
		);
		expect(await byId.get(ids[0]!)!.episodeNumber).toBe(4);
		expect(await byId.get(ids[0]!)!.episodeNumberEnd).toBeUndefined();
	});
});
