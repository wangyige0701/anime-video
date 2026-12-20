import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseEpisodeNumber } from '~shared/episode-number';
import type { OfficialEpisode } from '~server/src/integrations/bangumi/align';
import { numberOfficialSlots } from '~server/src/integrations/bangumi/sync';
import { Episode } from '~server/data/episode';
import { LibraryRoot } from '~server/data/library';
import { Series } from '~server/data/series';
import { createSeries } from '~server/src/library/create';
import { slotTargetName } from '~server/src/library/slots';

/**
 * 空集占位：集号推导、文件名生成、以及「文件出现后占位自动消失」。
 *
 * 三条都是绑定能不能成立的前提：占位的集号错了，落位的文件名就错；文件名解析不回同一个
 * 集号，「补第 5 集」就会变成「多出一集」；扫描不清理占位，列表里会出现两条第 5 集。
 */

function official(part: number, sort: number, kind: 'main' | 'special' = 'main', title = ''): OfficialEpisode {
	return {
		episodeId: part * 1000 + sort,
		subjectId: 100 + part,
		partIndex: part,
		kind,
		fromMainSubject: true,
		sort,
		order: sort,
		name: title,
		nameCn: title,
		title,
		airdate: '',
	};
}

describe('官方剧集转占位', () => {
	it('单条目：集号就是官方 sort，第 0 话保留为 0', () => {
		const rows = numberOfficialSlots([official(0, 0, 'main', '第 0 话'), official(0, 1), official(0, 2)]);
		expect(rows.map((row) => row.number)).toEqual([0, 1, 2]);
	});

	it('split cour：第二个条目的 sort 从 1 重新数，按播出顺序递推成连续集号', () => {
		const rows = numberOfficialSlots([official(0, 1), official(0, 2), official(1, 1), official(1, 2)]);
		expect(rows.map((row) => row.number)).toEqual([1, 2, 3, 4]);
	});

	it('特别篇不占位：它没有稳定位置，也不属于「这一季缺第几集」', () => {
		const rows = numberOfficialSlots([official(0, 1), official(0, 2, 'special', '特别篇'), official(0, 2)]);
		expect(rows.map((row) => row.number)).toEqual([1, 2]);
		expect(rows.every((row) => row.kind === 'main')).toBe(true);
	});

	it('标题取官方中文名，缺省时为空串', () => {
		const rows = numberOfficialSlots([official(0, 1, 'main', '第一集'), official(0, 2)]);
		expect(rows.map((row) => row.title)).toEqual(['第一集', '']);
	});
});

describe('占位文件名', () => {
	it('按集号生成，且能被 parseEpisodeNumber 解回同一个集号', () => {
		for (const number of [0, 1, 5, 12, 108]) {
			const name = slotTargetName({ number, title: '标题' }, '.mkv');
			expect(name.endsWith('.mkv')).toBe(true);
			expect(parseEpisodeNumber(name)).toBe(number);
		}
	});

	it('官方标题里的非法字符被替换，长度不超上限', () => {
		const name = slotTargetName({ number: 3, title: '第 3 集: 名字/带*非法|字符?' }, '.mp4');
		expect(name).not.toMatch(/[\\/:*?"<>|]/);
		expect(parseEpisodeNumber(name)).toBe(3);
		expect([...name].length).toBeLessThanOrEqual(80);
	});

	it('标题超长时截断，仍然保住集号前缀', () => {
		const name = slotTargetName({ number: 7, title: '很'.repeat(120) }, '.mp4');
		expect([...name].length).toBeLessThanOrEqual(80);
		expect(name.startsWith('第 07 集')).toBe(true);
		expect(parseEpisodeNumber(name)).toBe(7);
	});

	it('没有扩展名时按 .mp4 兜底，没有标题时只留集号', () => {
		expect(slotTargetName({ number: 1, title: '' }, '')).toBe('第 01 集.mp4');
		expect(slotTargetName({ number: 2, title: '' }, '.mp4')).toBe('第 02 集.mp4');
	});
});

describe('占位的存取', () => {
	let root = '';

	beforeAll(async () => {
		// `realpath` 是必须的：Windows 的临时目录可能给 8.3 短名，白名单校验按长名比较
		root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), `anime-slots-${process.pid}-`)));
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
	async function makeSeason() {
		counter++;
		const result = await createSeries(
			{ rootIndex: 0, directoryName: `占位作品${counter}`, season: { directoryName: '第 1 季', subjectIds: [] } },
			() => {},
		);
		return { seasonId: await result.season.id, seriesId: result.series.id };
	}

	it('补齐只做加法：已有占位、已覆盖的集号都不重复补', async () => {
		const { seasonId } = await makeSeason();
		const season = await Series.getSeasonById(seasonId);
		const rows = [1, 2, 3].map((number) => ({ number, title: `第 ${number} 集`, kind: 'main' as const }));

		const first = await season.syncSlots(rows, new Set());
		expect(first.map((slot) => slot.number)).toEqual([1, 2, 3]);
		// 第 3 集已经有文件：再同步不补它
		const second = await season.syncSlots(rows, new Set([3]));
		expect(second).toEqual([]);
		expect((await season.getSlots()).map((slot) => slot.number)).toEqual([1, 2, 3]);
	});

	it('删掉的占位会记住集号，下次同步不补回来', async () => {
		const { seasonId } = await makeSeason();
		const season = await Series.getSeasonById(seasonId);
		await season.syncSlots(
			[1, 2, 3].map((number) => ({ number, title: '', kind: 'main' as const })),
			new Set(),
		);
		expect(await season.removeSlot('slot-2')).toBe(true);
		expect(await season.removeSlot('slot-2')).toBe(false);
		await season.waitDataSave();
		expect((await season.getSlots()).map((slot) => slot.number)).toEqual([1, 3]);

		const added = await season.syncSlots(
			[1, 2, 3].map((number) => ({ number, title: '', kind: 'main' as const })),
			new Set(),
		);
		expect(added).toEqual([]);
		expect((await season.getSlots()).map((slot) => slot.number)).toEqual([1, 3]);
	});

	it('文件出现后占位在扫描时自动消失（手工拷贝文件也成立）', async () => {
		const { seasonId } = await makeSeason();
		const season = await Series.getSeasonById(seasonId);
		await season.syncSlots(
			[1, 2].map((number) => ({ number, title: '', kind: 'main' as const })),
			new Set(),
		);
		await season.waitDataSave();

		// 不经过任何接口，直接把文件拷进季目录
		await fs.writeFile(path.join(season.getDirectory(), '第 02 集.mp4'), Buffer.from([0, 0, 0]));
		await Series.updateSeries(season.getSeries().getSeriesId());
		const next = await Series.getSeasonById(seasonId);
		const episodes = await Episode.getAllEpisodes(next);
		expect(episodes).toHaveLength(1);
		expect(await next.getSlots()).toEqual([
			// 剩下的仍是没有文件的那一集
			{ id: 'slot-1', number: 1, title: '', kind: 'main' },
		]);
	});
});
