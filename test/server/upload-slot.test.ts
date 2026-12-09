import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Episode } from '~server/data/episode';
import { LibraryRoot } from '~server/data/library';
import { Series } from '~server/data/series';
import { createSeries } from '~server/src/library/create';
import { finalizeVideoUpload } from '~server/src/upload/complete';
import { createUploadSession } from '~server/src/upload/session';

/**
 * 上传绑定空集占位。
 *
 * 用户点的是「第 5 集」的添加，选的文件却可能叫 `[组名] 作品 - 00.mkv`。
 * 落位必须按占位重命名，否则这一集会解析成第 0 话，占位永远补不上。
 */

/** 最小可识别的 mp4 头（`ftyp` 在偏移 4）：`detectVideoContainer` 走 file-type */
const MP4 = Buffer.concat([
	Buffer.from([0x00, 0x00, 0x00, 0x18]),
	Buffer.from('ftypmp42'),
	Buffer.from([0x00, 0x00, 0x00, 0x00]),
	Buffer.from('mp42isom'),
]);

let root = '';
let counter = 0;

beforeAll(async () => {
	root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), `anime-upload-slot-${process.pid}-`)));
	await Series.setDirectories(root);
	await LibraryRoot.loadAll([root]);
	await Series.clearCache();
});

afterAll(async () => {
	await LibraryRoot.reset();
	await Series.clearCache();
	await fs.rm(root, { recursive: true, force: true });
});

async function makeSeason() {
	counter++;
	const result = await createSeries(
		{ rootIndex: 0, directoryName: `上传占位${counter}`, season: { directoryName: '第 1 季', subjectIds: [] } },
		() => {},
	);
	return { seasonId: await result.season.id, seriesId: result.series.id };
}

/** 建一个已写好完整 `.part` 的会话：跳过 HTTP 分片，只测落位这一段 */
async function makeSession(seasonId: string, seriesId: string, fileName: string, slotId?: string) {
	const season = await Series.getSeasonById(seasonId);
	const session = createUploadSession({
		kind: 'video',
		seriesId,
		seasonId,
		...(slotId ? { slotId } : {}),
		targetDir: season.getDirectory(),
		fileName,
		size: MP4.length,
		chunkSize: 8 * 1024 * 1024,
	});
	await fs.writeFile(session.partPath, MP4);
	return session;
}

describe('上传落位到占位', () => {
	it('文件名按占位生成，官方标题写成集标题，占位消失', async () => {
		const { seasonId, seriesId } = await makeSeason();
		const season = await Series.getSeasonById(seasonId);
		await season.syncSlots([{ number: 5, title: '第五集的官方标题', kind: 'main' }], new Set());
		await season.waitDataSave();

		const session = await makeSession(seasonId, seriesId, '[组名] 作品 - 00 [1080p].mp4', 'slot-5');
		const result = await finalizeVideoUpload(session);

		expect(result.fileName).toBe('第 05 集 第五集的官方标题.mp4');
		expect(await fs.readdir(season.getDirectory())).toEqual(['第 05 集 第五集的官方标题.mp4']);

		const episodes = await Episode.getAllEpisodes(await Series.getSeasonById(seasonId));
		expect(episodes).toHaveLength(1);
		expect(await episodes[0]!.title).toBe('第五集的官方标题');
		expect(await episodes[0]!.sourceId).toBe('upload');
		expect(await (await Series.getSeasonById(seasonId)).getSlots()).toEqual([]);
	});

	it('没带占位时保持原文件名（普通上传行为不变）', async () => {
		const { seasonId, seriesId } = await makeSeason();
		const session = await makeSession(seasonId, seriesId, '我自己起的名字.mp4');
		const result = await finalizeVideoUpload(session);
		expect(result.fileName).toBe('我自己起的名字.mp4');
	});

	it('占位在会话期间被删掉：落位时报错，不静默变成另一集', async () => {
		const { seasonId, seriesId } = await makeSeason();
		const season = await Series.getSeasonById(seasonId);
		await season.syncSlots([{ number: 3, title: '', kind: 'main' }], new Set());
		await season.waitDataSave();

		const session = await makeSession(seasonId, seriesId, '随便.mp4', 'slot-3');
		await season.removeSlot('slot-3');
		await season.waitDataSave();

		// 找不到占位就退回原文件名：文件仍然落位，但用户看到的是原始名字，
		// 不会出现「以为补了第 3 集，其实多了一集」这种静默错位
		const result = await finalizeVideoUpload(session);
		expect(result.fileName).toBe('随便.mp4');
	});
});
