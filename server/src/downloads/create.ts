/**
 * 提交一个下载任务的编排。
 *
 * 从控制器里拆出来是为了可测：这一段全是「目标解析 + 互不信任的校验」，
 * 用 HTTP 层去测它只能覆盖到「参数格式」，覆盖不到「季与集是否互相印证」「同一磁力重复提交」。
 *
 * 校验顺序是刻意的：先把目标解析清楚、再确认下载器可用、最后才打扰下载器。
 * 任何一步失败，磁盘和下载器都没有被改动过。
 */
import { randomUUID } from 'node:crypto';
import { Status } from '~shared/http-status';
import { Series } from '~server/data/series';
import { ApiError } from '~server/src/error';
import { engineFromSettings, infohashOf } from '~server/src/downloader';
import { assertWritableDirectory } from '~server/src/library/paths';
import { readSettings } from '~server/src/settings/store';
import { assertDiskSpace } from '~server/src/utils/disk';
import { addDownloadTask, listDownloadTasks } from './store';
import type { DownloadTask } from './store';
import type { DownloadCreateInput } from '~server/src/schema/download';

/** 正在跑的状态：同一磁力不允许重复挂任务 */
const ACTIVE_STATES = new Set(['created', 'downloading', 'completed', 'placed']);

export async function submitDownload(input: DownloadCreateInput): Promise<DownloadTask> {
	const infohash = infohashOf(input.magnet);
	if (!infohash) {
		const message = '磁力里没有合法的 infohash';
		throw new ApiError(Status.Failed, message, message);
	}

	const season = await Series.getSeasonById(input.seasonId);
	const savePath = season.getDirectory();
	await assertWritableDirectory(savePath);

	// 空集占位：必须属于目标季，否则落位会找不到目标（占位 id 是 `slot-<集号>`，可猜但不可越季）
	if (input.slotId && !(await season.findSlot(input.slotId))) {
		const message = '这条空集占位已经不存在，请刷新后重试';
		throw new ApiError(Status.Failed, message, message);
	}

	let episodeId: string | undefined;
	if (input.kind === 'replace') {
		const episode = await Series.getEpisodeById(input.episodeId!);
		// 集与季必须相互印证：伪造一个别的季的 episodeId 不该能改到那一集
		if ((await episode.getSeason().id) !== (await season.id)) {
			const message = '这一集不属于目标季，请刷新页面后重试';
			throw new ApiError(Status.Failed, message, message);
		}
		episodeId = await episode.id;
	}

	const engine = engineFromSettings(await readSettings());
	if (!engine) {
		const message = '还没有配置下载器：请先到「设置 → 下载源」里启用 qBittorrent 或 aria2';
		throw new ApiError(Status.Failed, message, message);
	}

	const running = (await listDownloadTasks()).find(
		(task) => task.infohash === infohash && ACTIVE_STATES.has(task.state),
	);
	if (running) {
		const message = `这个资源已经在下载中（${running.title || running.taskId}）`;
		throw new ApiError(Status.Conflict, message, message);
	}

	await assertDiskSpace(savePath);

	let added: { taskId: string };
	try {
		added = await engine.add({ magnet: input.magnet, savePath, ...(input.title ? { name: input.title } : {}) });
	} catch (error) {
		// 适配器给的是可读文案（登录失败 / 拒绝磁力 / 连不上），原样透出
		if (error instanceof ApiError) {
			throw error;
		}
		const message = `无法提交给下载器：${error instanceof Error ? error.message : String(error)}`;
		throw new ApiError(Status.BadGateway, message, message);
	}

	return await addDownloadTask({
		taskId: randomUUID().replace(/-/g, ''),
		engineTaskId: added.taskId,
		engineKind: engine.kind,
		kind: input.kind,
		seriesId: await season.getSeries().getSeriesId(),
		seasonId: input.seasonId,
		...(episodeId ? { episodeId } : {}),
		...(input.slotId ? { slotId: input.slotId } : {}),
		magnet: input.magnet,
		infohash,
		title: input.title ?? '',
		savePath,
	});
}
