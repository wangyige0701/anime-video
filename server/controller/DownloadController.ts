import type Koa from 'koa';
import { Context, Controller, HttpMethod, Inject, Singleton } from 'koa-use-decorator-router';
import { ServerRoot } from '~shared/server-route-config';
import { Status } from '~shared/http-status';
import { EVENT_NAMES } from '~shared/events';
import { Validate } from '~server/decorators/validate';
import { ApiError } from '~server/src/error';
import { eventBus } from '~server/src/event/bus';
import { engineFromSettings } from '~server/src/downloader';
import { rateLimiter } from '~server/src/security/rate-limit';
import { readSettings } from '~server/src/settings/store';
import { downloadCreateSchema, type DownloadCreateInput } from '~server/src/schema/download';
import { submitDownload } from '~server/src/downloads/create';
import {
	findDownloadTask,
	listDownloadTasks,
	patchDownloadTask,
	removeDownloadTask,
	toTaskView,
} from '~server/src/downloads/store';
import { placeDownloadTask } from '~server/src/downloads/place';
import { refreshDownloadTasks } from '~server/src/downloads/refresh';

/**
 * 下载任务（交给外部下载器）。
 *
 * 这一层只做「把磁力交给下载器并记账」，**没有下载逻辑、也没有后台轮询**：进度在用户点
 * 「刷新」时问一次下载器（见 `downloads/refresh.ts`），落位靠后续那一批。目标季与集只由
 * id 反查，`savePath` 一律取季目录——客户端给写盘位置等于开放任意写文件。
 *
 * 未配置下载器时接口直接 400：前端本该不渲染「交给下载器」，但接口不能依赖前端的自觉。
 */
@Singleton()
@Controller(ServerRoot.DATA)
export class DownloadController {
	@HttpMethod.Get('/downloads')
	public async list(@Context() ctx: Koa.Context) {
		const tasks = await listDownloadTasks();
		const settings = await readSettings();
		const engine = settings.download.engine;
		return ctx.Success({
			tasks: tasks.map(toTaskView),
			// 前端据此决定「交给下载器」是否渲染，省掉一次设置请求
			engine: { kind: engine.kind, configured: engine.kind !== 'none' && Boolean(engine.url) },
		});
	}

	/**
	 * 手动刷新进度。
	 *
	 * 没有后台轮询：点一次问一次。返回失败原因（不改任务状态）与「这一轮下完了哪些」，
	 * 前端据此提示可以入库。
	 */
	@HttpMethod.Post('/downloads/refresh')
	public async refresh(@Context() ctx: Koa.Context) {
		const result = await refreshDownloadTasks();
		ctx.log.info(
			{ event: 'download.tasks.refreshed', sampled: result.sampled, failed: result.failures.length },
			'Download tasks refreshed',
		);
		return ctx.Success(result);
	}

	@HttpMethod.Post('/downloads')
	@Validate(() => downloadCreateSchema)
	public async create(@Context() ctx: Koa.Context) {
		rateLimiter.consume('downloadTask');
		const task = await submitDownload(ctx.request.body as DownloadCreateInput);
		ctx.log.info(
			{
				event: 'download.task.created',
				taskId: task.taskId,
				kind: task.kind,
				engine: task.engineKind,
				seriesId: task.seriesId,
				seasonId: task.seasonId,
			},
			'Download task created',
		);
		return ctx.Success(toTaskView(task));
	}

	/**
	 * 重试一次。
	 *
	 * 只允许 `error` 且还没重试过的任务：重试解决的是「下载器抖了 / 配置刚补上」，
	 * 不是「种子死了」。第二次失败就该让用户换个资源，而不是无限重试。
	 */
	@HttpMethod.Post('/downloads/:taskId/retry')
	public async retry(@Context() ctx: Koa.Context, @Inject('taskId') taskId: string) {
		rateLimiter.consume('downloadTask');
		const task = await findDownloadTask(taskId);
		if (!task) {
			throw new ApiError(Status.NotFound, '任务不存在', '任务不存在');
		}
		if (task.state !== 'error') {
			const message = '只有失败的任务可以重试';
			throw new ApiError(Status.Failed, message, message);
		}
		if (task.retryCount >= 1) {
			const message = '这个任务已经重试过一次了：请换一个资源重新开始';
			throw new ApiError(Status.Failed, message, message);
		}

		const engine = engineFromSettings(await readSettings());
		if (!engine) {
			const message = '下载器未配置，无法重试';
			throw new ApiError(Status.Failed, message, message);
		}

		let added: { taskId: string };
		try {
			added = await engine.add({
				magnet: task.magnet,
				savePath: task.savePath,
				...(task.title ? { name: task.title } : {}),
			});
		} catch (error) {
			if (error instanceof ApiError) {
				throw error;
			}
			const message = `无法提交给下载器：${error instanceof Error ? error.message : String(error)}`;
			throw new ApiError(Status.BadGateway, message, message);
		}

		const updated = await patchDownloadTask(taskId, {
			state: 'created',
			progress: 0,
			message: undefined,
			...(added.taskId !== task.engineTaskId ? { engineTaskId: added.taskId } : {}),
			retryCount: task.retryCount + 1,
		});
		ctx.log.info({ event: 'download.task.retried', taskId, engine: engine.kind }, 'Download task retried');
		return ctx.Success(updated ? toTaskView(updated) : undefined);
	}

	/**
	 * 手动标记「已经下载完成」。
	 *
	 * 为什么需要它：没有后台轮询时，「下载器关了 / 地址填错 / 用户把任务从 qB 里挪走了」
	 * 都会让刷新一直拿不到 `completed`，而文件其实已经躺在季目录里。这里给一个不猜的出口：
	 * 状态由用户确认，服务端只照做。
	 *
	 * 幂等：已经是 `completed` / `placed` / `done` 时原样返回，不报错。
	 */
	@HttpMethod.Post('/downloads/:taskId/complete')
	public async markCompleted(@Context() ctx: Koa.Context, @Inject('taskId') taskId: string) {
		const task = await findDownloadTask(taskId);
		if (!task) {
			throw new ApiError(Status.NotFound, '任务不存在', '任务不存在');
		}
		if (task.state === 'error') {
			const message = '失败的任务不能标记完成：请先重试，或放弃后重新添加';
			throw new ApiError(Status.Failed, message, message);
		}
		const updated = await patchDownloadTask(taskId, { state: 'completed', progress: 1, message: undefined });
		ctx.log.info({ event: 'download.task.marked', taskId }, 'Download task marked complete');
		if (!updated) {
			return ctx.Success(undefined);
		}
		// 标记完成意味着「文件已经在季目录里了」，顺手入库；失败只落在任务的 message 上，
		// 不把「下载完成」这个事实变成一次失败响应
		try {
			await placeDownloadTask(updated);
		} catch (error) {
			ctx.log.warn(
				{ event: 'download.task.place.failed', taskId, err: error },
				'Download task place failed after manual complete',
			);
		}
		const latest = await findDownloadTask(taskId);
		return ctx.Success(latest ? toTaskView(latest) : undefined);
	}

	/**
	 * 手动入库（重试落位）。
	 *
	 * 自动落位在刷新与手动标记完成时都会跑一次；这个入口给「当时失败、原因已经处理好」的场景，
	 * 不必重新下载。
	 */
	@HttpMethod.Post('/downloads/:taskId/place')
	public async place(@Context() ctx: Koa.Context, @Inject('taskId') taskId: string) {
		const task = await findDownloadTask(taskId);
		if (!task) {
			throw new ApiError(Status.NotFound, '任务不存在', '任务不存在');
		}
		await placeDownloadTask(task);
		const latest = await findDownloadTask(taskId);
		ctx.log.info({ event: 'download.task.placed', taskId }, 'Download task placed');
		return ctx.Success(latest ? toTaskView(latest) : undefined);
	}

	/**
	 * 取消并删除任务记录。
	 *
	 * `deleteFiles` 固定 false：取消的语义是「别再跟踪了」，不是「把我下了一半的东西删掉」。
	 * 下载器里删任务失败也照删记录——记录留着只会让用户以为还能点。
	 */
	@HttpMethod.Delete('/downloads/:taskId')
	public async cancel(@Context() ctx: Koa.Context, @Inject('taskId') taskId: string) {
		const task = await findDownloadTask(taskId);
		if (!task) {
			throw new ApiError(Status.NotFound, '任务不存在', '任务不存在');
		}

		const engine = engineFromSettings(await readSettings());
		let engineError: string | undefined;
		if (engine) {
			try {
				await engine.remove(task.engineTaskId);
			} catch (error) {
				engineError = error instanceof Error ? error.message : String(error);
			}
		}

		await removeDownloadTask(taskId);
		// 记录已经没了，前端靠这一帧知道要删掉那一行（SSE 载荷的 `state = removed`）
		eventBus.emit(EVENT_NAMES.downloadProgress, { taskId, state: 'removed', progress: 0 });

		ctx.log.info(
			{ event: 'download.task.cancelled', taskId, engineError: engineError ? 'yes' : 'no' },
			'Download task cancelled',
		);
		return ctx.Success({ deleted: true, engineError });
	}
}
