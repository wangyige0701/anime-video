import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EVENT_NAMES } from '~shared/events';
import { Episode } from '~server/data/episode';
import { LibraryRoot } from '~server/data/library';
import { Series } from '~server/data/series';
import { eventBus } from '~server/src/event/bus';
import { createSeries } from '~server/src/library/create';
import { clearSettingsCache, updateSettings } from '~server/src/settings/store';
import { resetQbittorrentSessions } from '~server/src/downloader/qbittorrent';
import { downloadCreateSchema } from '~server/src/schema/download';
import { submitDownload } from '~server/src/downloads/create';
import { refreshDownloadTasks } from '~server/src/downloads/refresh';
import {
	addDownloadTask,
	listDownloadTasks,
	patchDownloadTask,
	resetDownloadTasks,
	toTaskView,
} from '~server/src/downloads/store';

/**
 * 下载任务：任务表、手动刷新、提交编排。
 *
 * 没有后台轮询，所以这里也不测「定时器做了什么」——测的是「点一次刷新拿到什么」。
 * 下载器仍用本地假 qB 服务：要覆盖的正是「协议细节」与「下载器说了什么」。
 */

const roots: string[] = [];
const HASH = 'b'.repeat(40);
const MAGNET = `magnet:?xt=urn:btih:${HASH}`;

let dataDir: string;
let qb: { url: string; progress: () => string; state: () => string; close(): Promise<void> };

beforeEach(async () => {
	// 数据目录必须在**任何**数据层调用之前设好：`resetDownloadTasks()` 与 `clearSettingsCache()`
	// 都会按 `getDataDirectory()` 定位文件，晚一步就会把空任务表写进服务目录（`server/downloads.json`）
	dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'anime-downloads-'));
	process.env.ANIME_VIDEO_DATA_DIR = dataDir;

	await LibraryRoot.reset();
	await Series.clearCache();
	await resetDownloadTasks();
	clearSettingsCache();
	resetQbittorrentSessions();
});

afterEach(async () => {
	await resetDownloadTasks();
	await LibraryRoot.reset();
	await Series.clearCache();
	clearSettingsCache();
	resetQbittorrentSessions();
	eventBus.reset();
	delete process.env.ANIME_VIDEO_DATA_DIR;
	await fs.rm(dataDir, { recursive: true, force: true });
	currentRoot = null;
	await qb?.close();
});

afterAll(async () => {
	await Promise.all(roots.map((root) => fs.rm(root, { recursive: true, force: true })));
});

/** 假 qB：登录、加种、按 hash 报进度。`progress`/`state` 用闭包控制，测试里随时改 */
async function startQb() {
	let progress = 0.3;
	let state = 'downloading';
	const instance = http.createServer((req, res) => {
		req.resume();
		const url = req.url ?? '';
		if (url === '/api/v2/auth/login') {
			res.writeHead(200, { 'Content-Type': 'text/plain', 'Set-Cookie': 'SID=test; path=/' });
			res.end('Ok.');
			return;
		}
		if (url === '/api/v2/torrents/add') {
			res.writeHead(200).end('Ok.');
			return;
		}
		if (url.startsWith('/api/v2/torrents/info')) {
			res.writeHead(200, { 'Content-Type': 'application/json' });
			res.end(JSON.stringify([{ state: state, progress: progress, save_path: 'D:/x' }]));
			return;
		}
		res.writeHead(404).end('nope');
	});
	await new Promise<void>((resolve) => instance.listen(0, '127.0.0.1', resolve));
	const address = instance.address() as AddressInfo;
	qb = {
		url: `http://127.0.0.1:${address.port}`,
		progress: () => String(progress),
		state: () => state,
		close: () => new Promise<void>((resolve) => instance.close(() => resolve())),
	};
	// 设置下载引擎指向这个假服务
	await updateSettings({
		download: {
			engine: { kind: 'qbittorrent', url: qb.url, username: 'admin', password: 'x' },
		},
	});
	return {
		set(next: { progress?: number; state?: string }) {
			progress = next.progress ?? progress;
			state = next.state ?? state;
		},
	};
}

/**
 * 建一个季。
 *
 * 用 `createSeries()` 而不是手建目录：它负责「建目录 → 写库 → 返回 DTO」，手抄一遍
 * 只会在标题与 sort 的默认值上出偏差。
 *
 * 目录白名单写进本用例自己的 `ANIME_VIDEO_DATA_DIR`（`Common.__path` 是 getter，随环境
 * 变量走），所以并行跑在同一进程里的其它用例文件读不到这个临时根。
 */
let currentRoot: string | null = null;
let seasonCounter = 0;

async function makeSeason() {
	if (!currentRoot) {
		// `realpath` 是必须的：Windows 的 `os.tmpdir()` 可能给 8.3 短名（`D://CACHE~1//temp`），
		// 而白名单校验拿 `realpath` 的长名去比，短名根会让每一次写入都 403
		const root = await fs.realpath(
			await fs.mkdtemp(path.join(os.tmpdir(), `anime-video-downloads-${process.pid}-`)),
		);
		roots.push(root);
		currentRoot = root;
		await Series.setDirectories(root);
		await LibraryRoot.loadAll([root]);
		await Series.clearCache();
	}
	seasonCounter++;
	const result = await createSeries(
		{ rootIndex: 0, directoryName: `作品${seasonCounter}`, season: { directoryName: '第 1 季', subjectIds: [] } },
		() => {},
	);
	return { seasonId: await result.season.id, seriesId: result.series.id };
}

describe('下载任务入参', () => {
	it('换源必须带 episodeId，新增集不能带', () => {
		const base = { seasonId: 's1', magnet: MAGNET };
		expect(downloadCreateSchema.safeParse({ ...base, kind: 'replace' }).success).toBe(false);
		expect(downloadCreateSchema.safeParse({ ...base, kind: 'ingest', episodeId: 'e1' }).success).toBe(false);
		expect(downloadCreateSchema.safeParse({ ...base, kind: 'replace', episodeId: 'e1' }).success).toBe(true);
	});

	it('空集占位只允许和新增一起用，且 id 必须是 slot-<集号>', () => {
		const base = { seasonId: 's1', magnet: MAGNET };
		expect(downloadCreateSchema.safeParse({ ...base, kind: 'ingest', slotId: 'slot-5' }).success).toBe(true);
		// 换源已经有目标集，再给占位就是两个目标
		expect(
			downloadCreateSchema.safeParse({ ...base, kind: 'replace', episodeId: 'e1', slotId: 'slot-5' }).success,
		).toBe(false);
		expect(downloadCreateSchema.safeParse({ ...base, kind: 'ingest', slotId: '5' }).success).toBe(false);
	});

	it('拒绝不是磁力的输入', () => {
		expect(
			downloadCreateSchema.safeParse({ kind: 'ingest', seasonId: 's1', magnet: 'https://x/a.torrent' }).success,
		).toBe(false);
		// 有 magnet: 前缀但没有 infohash
		expect(downloadCreateSchema.safeParse({ kind: 'ingest', seasonId: 's1', magnet: 'magnet:?dn=x' }).success).toBe(
			false,
		);
	});
});

describe('任务表', () => {
	const base = {
		engineTaskId: HASH,
		engineKind: 'qbittorrent' as const,
		kind: 'ingest' as const,
		seriesId: 'series-1',
		seasonId: 'season-1',
		magnet: MAGNET,
		infohash: HASH,
		title: '某动画 第 01 集',
		savePath: 'D:/library/作品/第 1 季',
	};

	it('新任务从 created 开始，列表按创建时间倒序', async () => {
		const first = await addDownloadTask({ ...base, taskId: 't1' });
		await new Promise((resolve) => setTimeout(resolve, 2));
		const second = await addDownloadTask({ ...base, taskId: 't2', infohash: 'c'.repeat(40) });

		expect(first.state).toBe('created');
		expect(first.progress).toBe(0);
		const list = await listDownloadTasks();
		expect(list.map((task) => task.taskId)).toEqual([second.taskId, first.taskId]);
	});

	it('进度没变化时不写盘也不广播', async () => {
		await addDownloadTask({ ...base, taskId: 't1' });
		await patchDownloadTask('t1', { state: 'downloading', progress: 0.5 });

		let emits = 0;
		const off = eventBus.on(EVENT_NAMES.downloadProgress, () => emits++);
		// 同样的 0.5 再写一次：没有可观察变化
		await patchDownloadTask('t1', { state: 'downloading', progress: 0.5 });
		expect(emits).toBe(0);

		// 0.501 会舍入成 0.5 以外的新值 → 广播一次
		await patchDownloadTask('t1', { progress: 0.51 });
		expect(emits).toBe(1);
		off();
	});

	it('对外视图不带磁力与写盘路径', async () => {
		const task = await addDownloadTask({ ...base, taskId: 't1' });
		const view = toTaskView(task);
		expect(view).not.toHaveProperty('magnet');
		expect(view).not.toHaveProperty('savePath');
		expect(view.title).toBe(base.title);
	});
});

describe('手动刷新进度', () => {
	it('采样到 100% 时置 completed 并广播', async () => {
		const control = await startQb();
		const { seasonId } = await makeSeason();
		await submitDownload({ kind: 'ingest', seasonId, magnet: MAGNET, title: '某动画 第 01 集' });

		const states: string[] = [];
		const off = eventBus.on(EVENT_NAMES.downloadProgress, (data) => {
			states.push((data as { state: string }).state);
		});

		const first = await refreshDownloadTasks();
		expect(first.sampled).toBe(1);
		expect(first.failures).toEqual([]);
		expect((await listDownloadTasks())[0]!.state).toBe('downloading');

		control.set({ progress: 1, state: 'uploading' });
		const second = await refreshDownloadTasks();
		expect(second.completed).toHaveLength(1);
		expect((await listDownloadTasks())[0]!.state).toBe('completed');
		expect(states).toContain('completed');
		off();
	});

	it('查询失败只记进结果，不改任务状态', async () => {
		const control = await startQb();
		const { seasonId } = await makeSeason();
		await submitDownload({ kind: 'ingest', seasonId, magnet: MAGNET });
		await refreshDownloadTasks();

		// 下载器报错态 → 任务判失败
		control.set({ state: 'error' });
		await refreshDownloadTasks();
		expect((await listDownloadTasks())[0]!).toMatchObject({ state: 'error' });

		// 换回失败原因：网络层的失败不该把任务判死
		const { taskId } = (await listDownloadTasks())[0]!;
		await patchDownloadTask(taskId, { state: 'downloading' });
		await qb.close();
		const outcome = await refreshDownloadTasks();
		expect(outcome.failures).toHaveLength(1);
		expect((await listDownloadTasks())[0]!.state).toBe('downloading');
	});

	it('下载器未配置时直接报错，不逐个任务失败', async () => {
		await updateSettings({ download: { engine: { kind: 'none' } } });
		await expect(refreshDownloadTasks()).rejects.toMatchObject({ code: 400 });
	});

	it('已完成的任务不再重复采样', async () => {
		await startQb();
		const { seasonId } = await makeSeason();
		await submitDownload({ kind: 'ingest', seasonId, magnet: MAGNET });
		const task = (await listDownloadTasks())[0]!;
		await patchDownloadTask(task.taskId, { state: 'completed' });

		expect((await refreshDownloadTasks()).sampled).toBe(0);
	});
});

describe('提交下载任务', () => {
	it('目标季与 infohash 落进任务，写盘目录取季目录', async () => {
		await startQb();
		const { seasonId } = await makeSeason();

		const task = await submitDownload({ kind: 'ingest', seasonId, magnet: MAGNET, title: '第 01 集' });
		expect(task).toMatchObject({ state: 'created', seasonId, infohash: HASH, engineKind: 'qbittorrent' });
		// qB 的任务键就是 infohash
		expect(task.engineTaskId).toBe(HASH);
		expect(task.savePath.endsWith('第 1 季')).toBe(true);
		expect(task.episodeId).toBeUndefined();
	});

	it('同一磁力重复提交 409', async () => {
		await startQb();
		const { seasonId } = await makeSeason();
		await submitDownload({ kind: 'ingest', seasonId, magnet: MAGNET });
		await expect(submitDownload({ kind: 'ingest', seasonId, magnet: MAGNET })).rejects.toMatchObject({ code: 409 });
	});

	it('换源时集不属于目标季 → 400', async () => {
		await startQb();
		const first = await makeSeason();
		const second = await makeSeason();

		// 在 first 季里放一个视频，扫描出集
		const season = await Series.getSeasonById(first.seasonId);
		await fs.writeFile(path.join(season.getDirectory(), '第 01 集.mp4'), Buffer.from([0, 0, 0]));
		await Series.updateSeries(first.seriesId);
		const [episode] = await Episode.getAllEpisodes(await Series.getSeasonById(first.seasonId));

		await expect(
			submitDownload({
				kind: 'replace',
				seasonId: second.seasonId,
				episodeId: await episode!.id,
				magnet: MAGNET,
			}),
		).rejects.toMatchObject({ code: 400 });
	});

	it('没配下载器时 400，且不碰磁盘', async () => {
		await updateSettings({ download: { engine: { kind: 'none' } } });
		const { seasonId } = await makeSeason();
		await expect(submitDownload({ kind: 'ingest', seasonId, magnet: MAGNET })).rejects.toMatchObject({ code: 400 });
		expect(await listDownloadTasks()).toEqual([]);
	});
});

describe('下载落位', () => {
	/** 最小可识别的 mp4 头（`ftyp` 在偏移 4）：`detectVideoContainer` 走 file-type */
	const MP4 = Buffer.concat([
		Buffer.from([0x00, 0x00, 0x00, 0x18]),
		Buffer.from('ftypmp42'),
		Buffer.from([0x00, 0x00, 0x00, 0x00]),
		Buffer.from('mp42isom'),
	]);

	async function downloadInto(seasonId: string, fileName: string, content: Buffer = MP4) {
		const season = await Series.getSeasonById(seasonId);
		await fs.writeFile(path.join(season.getDirectory(), fileName), content);
	}

	it('新增集：下完自动入库，写 mikan:<infohash> 来源，任务置 done', async () => {
		const control = await startQb();
		const { seasonId } = await makeSeason();
		await submitDownload({ kind: 'ingest', seasonId, magnet: MAGNET, title: '第 01 集' });
		await downloadInto(seasonId, '第 01 集.mp4');

		control.set({ progress: 1, state: 'uploading' });
		const outcome = await refreshDownloadTasks();
		expect(outcome.completed).toHaveLength(1);
		expect(outcome.failures).toEqual([]);

		const task = (await listDownloadTasks())[0]!;
		expect(task.state).toBe('done');
		expect(task.placedEpisodeId).toBeTruthy();

		const episodes = await Episode.getAllEpisodes(await Series.getSeasonById(seasonId));
		expect(episodes).toHaveLength(1);
		expect(await episodes[0]!.sourceId).toBe(`mikan:${HASH}`);
		// 下载器本来就把它下在季目录里：落位只是认领，不该因为「自己占着这个名字」加 -2
		expect(await fs.readdir((await Series.getSeasonById(seasonId)).getDirectory())).toEqual(['第 01 集.mp4']);
	});

	it('绑定空集占位：按集号重命名、官方标题写进集、占位消失', async () => {
		const control = await startQb();
		const { seasonId } = await makeSeason();
		const season = await Series.getSeasonById(seasonId);
		await season.syncSlots([{ number: 5, title: '第五集的官方标题', kind: 'main' }], new Set());
		await season.waitDataSave();

		await submitDownload({ kind: 'ingest', seasonId, magnet: MAGNET, slotId: 'slot-5', title: '某资源' });
		// 发布组的命名解析出来是第 0 话；落位必须按占位走，不能跟着它变成另一集
		await downloadInto(seasonId, '[组名] 作品 - 00 [1080p].mp4');

		control.set({ progress: 1, state: 'uploading' });
		const outcome = await refreshDownloadTasks();
		expect(outcome.failures).toEqual([]);

		const task = (await listDownloadTasks())[0]!;
		expect(task.state).toBe('done');

		const next = await Series.getSeasonById(seasonId);
		expect(await fs.readdir(next.getDirectory())).toEqual(['第 05 集 第五集的官方标题.mp4']);
		const episodes = await Episode.getAllEpisodes(next);
		expect(episodes).toHaveLength(1);
		expect(await episodes[0]!.title).toBe('第五集的官方标题');
		expect(await episodes[0]!.sourceId).toBe(`mikan:${HASH}`);
		// 占位被文件填上，扫描时已清掉
		expect(await next.getSlots()).toEqual([]);
	});

	it('占位在下载期间被删掉：文件仍然入库，任务上写明去向', async () => {
		const control = await startQb();
		const { seasonId } = await makeSeason();
		const season = await Series.getSeasonById(seasonId);
		await season.syncSlots([{ number: 5, title: '', kind: 'main' }], new Set());
		await season.waitDataSave();

		await submitDownload({ kind: 'ingest', seasonId, magnet: MAGNET, slotId: 'slot-5' });
		await season.removeSlot('slot-5');
		await season.waitDataSave();

		await downloadInto(seasonId, '[组名] 作品 - 05.mp4');
		control.set({ progress: 1, state: 'uploading' });
		await refreshDownloadTasks();

		const task = (await listDownloadTasks())[0]!;
		expect(task.state).toBe('done');
		expect(task.message).toContain('占位已被删除');
		// 不因为占位没了就把下好的文件丢掉
		expect(await fs.readdir((await Series.getSeasonById(seasonId)).getDirectory())).toEqual([
			'[组名] 作品 - 05.mp4',
		]);
	});

	it('找不到刚下好的文件时停在 completed 并说明原因', async () => {
		const control = await startQb();
		const { seasonId } = await makeSeason();
		await submitDownload({ kind: 'ingest', seasonId, magnet: MAGNET });

		control.set({ progress: 1, state: 'uploading' });
		const outcome = await refreshDownloadTasks();
		expect(outcome.failures[0]!.message).toContain('没有找到刚下好的视频');

		const task = (await listDownloadTasks())[0]!;
		// 下载完成这个事实不该被落位失败覆盖
		expect(task.state).toBe('completed');
		expect(task.message).toContain('入库失败');
	});

	it('容器不认时拒绝入库，文件留在原处', async () => {
		const control = await startQb();
		const { seasonId } = await makeSeason();
		await submitDownload({ kind: 'ingest', seasonId, magnet: MAGNET });
		await downloadInto(seasonId, '假视频.mp4', Buffer.from('这不是视频，只是一段文本'));

		control.set({ progress: 1, state: 'uploading' });
		const outcome = await refreshDownloadTasks();
		expect(outcome.failures[0]!.message).toContain('不是可识别的视频容器');
		// 不删用户的数据：坏文件还得让用户自己看一眼
		expect(await fs.readdir((await Series.getSeasonById(seasonId)).getDirectory())).toContain('假视频.mp4');
	});

	it('换源：新文件落位、旧文件进回收站、id 映射可查', async () => {
		const control = await startQb();
		const { seasonId, seriesId } = await makeSeason();
		await downloadInto(seasonId, '第 01 集.mp4');
		await Series.updateSeries(seriesId);
		const before = await Episode.getAllEpisodes(await Series.getSeasonById(seasonId));
		const oldId = await before[0]!.id;

		await submitDownload({ kind: 'replace', seasonId, episodeId: oldId, magnet: MAGNET });
		await downloadInto(seasonId, '第 01 集 重制.mp4');

		control.set({ progress: 1, state: 'uploading' });
		await refreshDownloadTasks();

		const task = (await listDownloadTasks())[0]!;
		expect(task.message).toBeUndefined();
		expect(task.state).toBe('done');
		expect(task.placedEpisodeId).not.toBe(oldId);
		expect(task.idMapPatch?.episodes).toEqual({ [oldId]: task.placedEpisodeId });

		const files = await fs.readdir((await Series.getSeasonById(seasonId)).getDirectory());
		expect(files).toContain('第 01 集 重制.mp4');
		expect(files).not.toContain('第 01 集.mp4');
	});
});
