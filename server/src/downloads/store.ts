/**
 * 下载任务表。
 *
 * 与上传会话的区别：上传会话只在内存（30 分钟 TTL，重启即忘，因为 `.part` 还在磁盘上
 * 可以重传），下载任务必须**持久化**——一个 20GB 的种子要下几个小时，重启服务就丢掉
 * 任务记录等于让用户自己去 qB 里找。
 *
 * 状态机（设计 4.2）：
 *
 * ```text
 * created → downloading → completed → placed → done
 *                     ↘ error（保留任务，可重试一次）
 * ```
 *
 * `completed` 与 `placed` 分开是有意义的：前者是「下载器说下完了」，后者是「已经落进季目录
 * 并登记成集」。中间隔着找文件、跨卷拷贝、换源迁移，任何一步失败都停在 `completed`，
 * 用户可以重试落位而不必重新下载。
 *
 * **没有后台轮询**：进度只在用户点「刷新」时问一次下载器（见 `downloads/refresh.ts`）。
 * 定时器要维护的东西（进程重启恢复、TTL 判死、订阅者计数启停、空转开销）远多于它带来的
 * 便利，而这个功能本来就允许「下完了自己点一下」。
 */
import { isUndefined } from '@wang-yige/utils';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Status } from '~shared/http-status';
import { EVENT_NAMES } from '~shared/events';
import { Data } from '~server/data/data';
import { ApiError } from '~server/src/error';
import { eventBus } from '~server/src/event/bus';
import { getDataDirectory } from '~server/src/utils/user-data-dir';
import type { DownloadEngineKind } from '~shared/download-defaults';

export const DOWNLOADS_FILE_NAME = 'downloads.json';

/**
 * 同时存在的任务上限。
 *
 * 设上限是为了挡住「脚本循环创建任务把记录表刷满」：每条记录都要占内存与一次磁盘写。
 */
export const DOWNLOAD_TASK_MAX = 32;

export type DownloadTaskState = 'created' | 'downloading' | 'completed' | 'placed' | 'done' | 'error';

/** 任务类型：新增一集 / 换掉某一集的片源 */
export type DownloadTaskKind = 'ingest' | 'replace';

export interface DownloadTask {
	taskId: string;
	/** 下载器侧标识：qB 是 infohash，aria2 是 gid */
	engineTaskId: string;
	engineKind: DownloadEngineKind;
	kind: DownloadTaskKind;
	seriesId: string;
	seasonId: string;
	/** 仅 `kind=replace` */
	episodeId?: string;
	/** 空集占位 id：落位时按占位的集号/标题命名，落完把占位消掉 */
	slotId?: string;
	magnet: string;
	infohash: string;
	/** 展示用标题（来自搜索结果），不参与命名 */
	title: string;
	/** 交给下载器的写盘目录（服务端视角） */
	savePath: string;
	state: DownloadTaskState;
	/** 0–1 */
	progress: number;
	/** `state=error` 时的可读原因 */
	message?: string;
	/** 已重试次数（只允许一次：重试解决的是「下载器抖了」，不是「种子死了」） */
	retryCount: number;
	/** 落位完成后的集 id；`kind=ingest` 时是新建的集，`replace` 时是迁移后的新 id */
	placedEpisodeId?: string;
	/** 换源落位后的 id 映射，随响应返回给前端做本地数据重映射 */
	idMapPatch?: { generatedAt: string; episodes: Record<string, string> };
	createdAt: number;
	updatedAt: number;
}

export interface DownloadsFile {
	tasks: DownloadTask[];
}

function downloadsFileOf() {
	return path.join(getDataDirectory(), DOWNLOADS_FILE_NAME);
}

async function store() {
	await fs.mkdir(getDataDirectory(), { recursive: true });
	return Data.instance<DownloadsFile>(downloadsFileOf(), { tasks: [] });
}

/** 对外视图：去掉磁力（可能很长，前端只在任务详情里需要标题与进度） */
export interface DownloadTaskView {
	taskId: string;
	kind: DownloadTaskKind;
	engineKind: DownloadEngineKind;
	seriesId: string;
	seasonId: string;
	episodeId?: string;
	/** 绑定中的空集占位（没有绑定时缺省） */
	slotId?: string;
	title: string;
	state: DownloadTaskState;
	progress: number;
	message?: string;
	retryCount: number;
	placedEpisodeId?: string;
	/** 换源落位后的 id 增量，前端据此把本地历史迁到新 id */
	idMapPatch?: { generatedAt: string; episodes: Record<string, string> };
	createdAt: number;
	updatedAt: number;
}

export function toTaskView(task: DownloadTask): DownloadTaskView {
	return {
		taskId: task.taskId,
		kind: task.kind,
		engineKind: task.engineKind,
		seriesId: task.seriesId,
		seasonId: task.seasonId,
		...(task.episodeId ? { episodeId: task.episodeId } : {}),
		...(task.slotId ? { slotId: task.slotId } : {}),
		title: task.title,
		state: task.state,
		progress: task.progress,
		...(task.message ? { message: task.message } : {}),
		retryCount: task.retryCount,
		...(task.placedEpisodeId ? { placedEpisodeId: task.placedEpisodeId } : {}),
		...(task.idMapPatch ? { idMapPatch: task.idMapPatch } : {}),
		createdAt: task.createdAt,
		updatedAt: task.updatedAt,
	};
}

/** 全部任务，按创建时间倒序（新的在前，前端列表直接用） */
export async function listDownloadTasks(): Promise<DownloadTask[]> {
	const file = await store();
	return [...(await file.read()).tasks].sort((a, b) => b.createdAt - a.createdAt);
}

export async function findDownloadTask(taskId: string): Promise<DownloadTask | undefined> {
	const file = await store();
	return (await file.read()).tasks.find((task) => task.taskId === taskId);
}

/** 还没到终态的任务：手动刷新与落位只看这些 */
export async function listUnfinishedDownloadTasks(): Promise<DownloadTask[]> {
	const tasks = await listDownloadTasks();
	return tasks.filter(
		(task) => task.state === 'created' || task.state === 'downloading' || task.state === 'completed',
	);
}

export async function addDownloadTask(
	task: Omit<DownloadTask, 'state' | 'progress' | 'retryCount' | 'createdAt' | 'updatedAt'>,
): Promise<DownloadTask> {
	const file = await store();
	const now = Date.now();
	const data = await file.read();
	if (data.tasks.length >= DOWNLOAD_TASK_MAX) {
		// 先清掉已到终态的旧记录给新任务腾位置，而不是直接拒绝
		const finished = data.tasks.filter((item) => item.state === 'done' || item.state === 'error');
		if (finished.length === 0) {
			const message = `下载任务已达上限（${DOWNLOAD_TASK_MAX} 个），请先清理已结束的任务`;
			throw new ApiError(Status.TooManyRequests, message, message);
		}
		finished.slice(0, Math.ceil(finished.length / 2)).forEach((item) => removeTaskRecord(data, item.taskId));
	}
	const created: DownloadTask = {
		...task,
		state: 'created',
		progress: 0,
		retryCount: 0,
		createdAt: now,
		updatedAt: now,
	};
	data.tasks.push(created);
	await file.flush();
	return created;
}

/**
 * 更新任务并广播。
 *
 * `progress` 舍入到整数百分比再存：每 2s 一次浮点进度会让 `downloads.json` 每两秒重写一次
 * 完全不同的字节，而前端显示到小数点后两位没有意义。变化不足 1% 时直接跳过写盘。
 */
export async function patchDownloadTask(
	taskId: string,
	patch: Partial<DownloadTask>,
): Promise<DownloadTask | undefined> {
	const file = await store();
	const data = await file.read();
	const task = data.tasks.find((item) => item.taskId === taskId);
	if (!task) {
		return void 0;
	}
	const nextProgress = isUndefined(patch.progress) ? task.progress : Math.round(clamp01(patch.progress) * 100) / 100;
	const changed =
		(!isUndefined(patch.state) && patch.state !== task.state) ||
		(!isUndefined(patch.message) && patch.message !== task.message) ||
		(!isUndefined(patch.placedEpisodeId) && patch.placedEpisodeId !== task.placedEpisodeId) ||
		(!isUndefined(patch.retryCount) && patch.retryCount !== task.retryCount) ||
		nextProgress !== task.progress;
	if (!changed) {
		return task;
	}

	Object.assign(task, patch, { progress: nextProgress, updatedAt: Date.now() });
	await file.flush();
	emitTask(task);
	return task;
}

/**
 * 广播一条任务快照。
 *
 * 终态（`done`）也照常发完整载荷：前端按 `state` 决定是收起进度条还是提示「已入库」，
 * 给它一个特殊形状反而要在两处判断。
 */
export function emitTask(task: DownloadTask) {
	eventBus.emit(EVENT_NAMES.downloadProgress, {
		taskId: task.taskId,
		kind: task.kind,
		state: task.state,
		progress: task.progress,
		title: task.title,
		seriesId: task.seriesId,
		seasonId: task.seasonId,
		...(task.episodeId ? { episodeId: task.episodeId } : {}),
		...(task.message ? { message: task.message } : {}),
		...(task.placedEpisodeId ? { placedEpisodeId: task.placedEpisodeId } : {}),
	});
}

export async function removeDownloadTask(taskId: string): Promise<boolean> {
	const file = await store();
	const data = await file.read();
	const removed = removeTaskRecord(data, taskId);
	if (!removed) {
		return false;
	}
	await file.flush();
	return true;
}

function removeTaskRecord(data: DownloadsFile, taskId: string) {
	const index = data.tasks.findIndex((item) => item.taskId === taskId);
	if (index < 0) {
		return false;
	}
	data.tasks.splice(index, 1);
	return true;
}

/** 清空任务表；只给测试用，真实流程一律走 `removeDownloadTask()` */
export async function resetDownloadTasks() {
	await Data.discard(downloadsFileOf());
}

function clamp01(value: number) {
	return Math.min(1, Math.max(0, value));
}
