/**
 * 手动刷新下载进度。
 *
 * **没有定时器**：由用户在任务面板点「刷新」触发一次（`POST /data/downloads/refresh`）。
 * 定时轮询看着省事，实际要连带维护进程重启恢复、TTL 判死、订阅者计数启停、空转开销
 * 与「定时器与请求同时跑」的竞态——而下载本来就是个「下完了自己点一下」的场景。
 *
 * 一次刷新只问「还没到终态」的任务；`completed` 之后的事（找文件、落位）归下一环，
 * 这里不重复打扰下载器。
 *
 * 失败策略：
 *
 * - **单个任务查询失败不改状态**，只在结果里带上原因——下载器重启、登录过期都会让一次
 *   查询抛错，把这当成「下载失败」会让一个好好的任务因为一次抖动被判死；
 * - **下载器未配置**是确定性的，直接 400 让用户去设置里配，而不是逐个任务报错。
 */
import { Status } from '~shared/http-status';
import { ApiError } from '~server/src/error';
import { engineFromSettings } from '~server/src/downloader';
import { readSettings } from '~server/src/settings/store';
import { placeDownloadTask } from './place';
import { listUnfinishedDownloadTasks, patchDownloadTask } from './store';
import type { DownloadTask } from './store';

/** 一次刷新里最多同时问几个任务：下载器是单机服务，并发太高只会让它排队 */
const SAMPLE_CONCURRENCY = 4;

export interface RefreshOutcome {
	sampled: number;
	/** 采样失败的任务数与原因（不改任务状态） */
	failures: Array<{ taskId: string; message: string }>;
	/** 这一轮里变成 `completed` 的任务，前端据此提示「可以入库了」 */
	completed: string[];
}

export async function refreshDownloadTasks(): Promise<RefreshOutcome> {
	const engine = engineFromSettings(await readSettings());
	if (!engine) {
		const message = '下载器未配置，无法刷新进度';
		throw new ApiError(Status.Failed, message, message);
	}

	const tasks = await listUnfinishedDownloadTasks();
	// `completed` 已经到终态，等落位那一环处理，不必再问下载器
	const pending = tasks.filter((task) => task.state === 'created' || task.state === 'downloading');

	const outcome: RefreshOutcome = { sampled: 0, failures: [], completed: [] };
	for (let index = 0; index < pending.length; index += SAMPLE_CONCURRENCY) {
		const batch = pending.slice(index, index + SAMPLE_CONCURRENCY);
		await Promise.all(batch.map((task) => sampleTask(engine, task, outcome)));
	}
	return outcome;
}

async function sampleTask(
	engine: NonNullable<ReturnType<typeof engineFromSettings>>,
	task: DownloadTask,
	outcome: RefreshOutcome,
) {
	try {
		const status = await engine.status(task.engineTaskId);
		outcome.sampled++;
		if (status.state === 'error') {
			await patchDownloadTask(task.taskId, {
				state: 'error',
				progress: status.progress,
				message: status.message || '下载器报告异常',
			});
			return;
		}
		if (status.state === 'completed') {
			const updated = await patchDownloadTask(task.taskId, {
				state: 'completed',
				progress: 1,
				message: undefined,
			});
			outcome.completed.push(task.taskId);
			// 下完就顺手入库：用户点一次刷新得到「已入库」，而不是再点第二个按钮。
			// 落位失败不抛出——任务留在 `completed` 并带上原因，用户可以单独重试入库。
			if (updated) {
				try {
					await placeDownloadTask(updated);
				} catch (error) {
					outcome.failures.push({
						taskId: task.taskId,
						message: error instanceof Error ? error.message : String(error),
					});
				}
			}
			return;
		}
		await patchDownloadTask(task.taskId, { state: 'downloading', progress: status.progress });
	} catch (error) {
		outcome.failures.push({
			taskId: task.taskId,
			message: error instanceof Error ? error.message : String(error),
		});
	}
}
