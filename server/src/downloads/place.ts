/**
 * 下载完成后的落位。
 *
 * 只有两件事：从下载器目录里认领那个视频文件，然后按「新增一集」或「换源」落进季目录。
 * 与上传的区别是**没有 `.part` 与声明体积**——文件是下载器写的，大小与完整性由它保证；
 * 我们能查的仍然要查：扩展名白名单 + 容器签名（挡住「下载器把别的东西改了个后缀」）。
 *
 * 找文件不靠「季目录里最大的视频」：季目录本来就可能有别的集，那样会认领错。
 * 判据是**任务创建之后才出现的**文件（mtime 晚于任务创建时间减一个宽限窗口），
 * 在候选里取最大的一个——一个种子通常就是一个视频，多文件合集取主片。
 *
 * 落位串行：同一时刻只允许一个任务做 rename / 跨盘 copy。两个大文件同时跨盘拷贝会把
 * 磁盘打满、界面拖死，这是性能约束不是优化项。
 */
import fs from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import path from 'node:path';
import { Status } from '~shared/http-status';
import { Series } from '~server/data/series';
import { ApiError } from '~server/src/error';
import { normalizeEntryName } from '~server/src/library/names';
import { extensionOf, slotTargetName } from '~server/src/library/slots';
import { assertWritableDirectory } from '~server/src/library/paths';
import { CONTAINER_HINT, detectVideoContainer } from '~server/src/upload/container';
import {
	findEpisodeByPath,
	moveIntoPlace,
	replaceEpisodeWithFile,
	resolveTargetName,
} from '~server/src/upload/replace';
import { patchDownloadTask } from './store';
import type { DownloadTask } from './store';

const SERVER = __APP_CONFIG__.server;

/** 扫描下载目录的最大深度：qB 对多文件种子会建一层目录，再深就不是一集了 */
const MAX_SCAN_DEPTH = 3;

/**
 * 「新文件」的宽限窗口。
 *
 * 下载器从建立文件到任务被记下来之间有几秒差距（qB 先建文件、再返回 Ok），
 * 用 `createdAt - 5min` 作下界足以覆盖，又不会把季目录里几年前的老片认成新下载。
 */
const FRESH_WINDOW_MS = 5 * 60 * 1000;

/** 落位串行锁：一条链，前一个失败不影响后一个继续排队 */
let placeChain: Promise<unknown> = Promise.resolve();

function withPlaceLock<T>(work: () => Promise<T>): Promise<T> {
	const run = placeChain.then(work, work);
	// 链条本身吞掉错误：每个调用方拿到的仍是自己的 reject
	placeChain = run.catch(() => void 0);
	return run;
}

/**
 * 落位一个已下载完成的任务。
 *
 * 成功置 `done` 并写 `placedEpisodeId`；失败**停留在 `completed`** 并附原因——
 * 下载已经完成这个事实不该被「落位失败」覆盖，用户可以修好原因后重试落位，不必重新下载。
 */
export async function placeDownloadTask(task: DownloadTask): Promise<DownloadTask> {
	if (task.state !== 'completed' && task.state !== 'placed') {
		const message = '下载还没完成，不能入库';
		throw new ApiError(Status.Failed, message, message);
	}
	if (task.state === 'placed') {
		// 幂等：重复点「入库」不该再动一次文件
		return task;
	}

	return await withPlaceLock(async () => {
		try {
			const placed = await place(task);
			const updated = await patchDownloadTask(task.taskId, {
				state: 'done',
				progress: 1,
				// 正常入库没有留言；占位在下载期间被删掉时说明文件去了哪
				message: placed.notice ?? void 0,
				placedEpisodeId: placed.episodeId,
				...(placed.idMapPatch ? { idMapPatch: placed.idMapPatch } : {}),
			});
			return updated ?? task;
		} catch (error) {
			const reason = error instanceof Error ? error.message : String(error);
			await patchDownloadTask(task.taskId, {
				state: 'completed',
				message: `入库失败：${reason}`,
			});
			throw error;
		}
	});
}

/** 落位结果：新集 id、换源的 id 映射、以及需要留在任务上的说明（占位被删等） */
export interface PlaceResult {
	episodeId: string;
	idMapPatch?: DownloadTask['idMapPatch'];
	notice?: string;
}

async function place(task: DownloadTask): Promise<PlaceResult> {
	await assertWritableDirectory(task.savePath);

	const source = await findDownloadedFile(task);
	const container = await detectVideoContainer(source);
	if (!container) {
		throw new ApiError(
			Status.Failed,
			`下载到的文件不是可识别的视频容器（${CONTAINER_HINT}）`,
			`下载到的文件不是可识别的视频容器（${CONTAINER_HINT}）`,
		);
	}

	const fileName = normalizeEntryName(path.basename(source));
	const sourceId = `mikan:${task.infohash}`;

	if (task.kind === 'replace') {
		if (!task.episodeId) {
			throw new ApiError(Status.Failed, '换源任务缺少目标集', '换源任务缺少目标集');
		}
		const result = await replaceEpisodeWithFile(
			{
				seriesId: task.seriesId,
				seasonId: task.seasonId,
				episodeId: task.episodeId,
				targetDir: task.savePath,
				sourcePath: source,
				fileName,
				sourceId,
				container,
			},
			() => {},
		);
		return { episodeId: result.episodeId, idMapPatch: result.replace?.idMapPatch };
	}

	const season = await Series.getSeasonById(task.seasonId);
	// 绑定占位：文件名由占位生成（`第 05 集 标题.ext`），落位后能反查回同一集。
	// 占位在下载期间被删掉时**不丢文件**：按普通新增落位，只在任务上留一句说明。
	const slot = task.slotId ? await season.findSlot(task.slotId) : void 0;
	const notice = task.slotId && !slot ? '原空集占位已被删除，文件已作为新的一集入库' : void 0;

	// 新增集：季内重名时加 -2 后缀。这里和上传不同——用户没机会预先改名，
	// 而「下到同一季里两集同名」在多文件种子里很常见，报冲突只会让人卡在这里
	const seed = slot ? slotTargetName(slot, extensionOf(fileName)) : fileName;
	const targetName = await resolveTargetName(task.savePath, seed, source);
	const target = path.join(task.savePath, targetName);
	// 源就在目标位置（下载器直接下到季目录）时什么都不用搬
	if (path.resolve(source) !== path.resolve(target)) {
		await moveIntoPlace(source, target);
	}

	await Series.updateSeries(task.seriesId);
	const episode = await findEpisodeByPath(season, target);
	if (!episode) {
		const message = '文件已保存，但扫描没有登记成集：请在详情页刷新查看';
		throw new ApiError(Status.InternalServerError, message, message);
	}
	// 网络片源标识：`mikan:<infohash>`，与上传的 `upload` 一起构成「这一集从哪来」
	await episode.updateSourceId(sourceId);
	if (slot) {
		// 官方标题/类型先写，再消占位：扫描是按文件名登记集的，标题不跟着文件名走
		if (slot.title) {
			await episode.updateTitle(slot.title);
		}
		await episode.updateKind(slot.kind);
		await season.consumeSlot(slot.id);
	}
	await episode.waitDataSave();

	return { episodeId: await episode.id, ...(notice ? { notice } : {}) };
}

/**
 * 在下载目录里找出这次下载的视频。
 *
 * 只认普通文件（`lstat`，不跟随符号链接）、扩展名在白名单、不以点开头（下载器的
 * `.!qB` / `.part` 临时文件都带点），并且 mtime 落在任务创建之后的窗口里。
 * 候选里取最大的：一个种子一部片，合集时主片通常最大。
 */
export async function findDownloadedFile(task: DownloadTask): Promise<string> {
	const since = task.createdAt - FRESH_WINDOW_MS;
	const candidates: Array<{ file: string; size: number }> = [];

	async function walk(directory: string, depth: number) {
		let entries: Dirent[];
		try {
			entries = await fs.readdir(directory, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			if (entry.name.startsWith('.')) {
				continue;
			}
			const target = path.join(directory, entry.name);
			if (entry.isDirectory()) {
				if (depth < MAX_SCAN_DEPTH) {
					await walk(target, depth + 1);
				}
				continue;
			}
			if (!entry.isFile()) {
				continue;
			}
			const extension = path.extname(entry.name).toLowerCase();
			if (!SERVER.allowedVideoExtensions.includes(extension)) {
				continue;
			}
			const stats = await fs.stat(target).catch(() => null);
			if (!stats || stats.mtimeMs < since) {
				continue;
			}
			candidates.push({ file: target, size: stats.size });
		}
	}

	await walk(task.savePath, 0);
	if (!candidates.length) {
		throw new ApiError(
			Status.Failed,
			'下载目录里没有找到刚下好的视频文件：请确认下载器已完成，或手动把文件放进这一季',
			'下载目录里没有找到刚下好的视频文件：请确认下载器已完成，或手动把文件放进这一季',
		);
	}
	candidates.sort((a, b) => b.size - a.size);
	return candidates[0]!.file;
}

/** 测试用：串行锁与任务表都回到初始状态 */
export function resetPlaceLock() {
	placeChain = Promise.resolve();
}
