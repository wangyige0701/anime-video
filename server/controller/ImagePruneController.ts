import type Koa from 'koa';
import { Context, Controller, HttpMethod, Inject, Singleton } from 'koa-use-decorator-router';
import { ServerRoot } from '~shared/server-route-config';
import { Status } from '~shared/http-status';
import { AdminOnly } from '~server/decorators/admin-only';
import { Validate } from '~server/decorators/validate';
import { ApiError } from '~server/src/error';
import { rateLimiter } from '~server/src/security/rate-limit';
import { findPruneJob, scanUnusedImages, startPrune } from '~server/src/library/image-prune';
import { imagePruneSchema, type ImagePruneInput } from '~server/src/schema/image-prune';

/**
 * 零引用图片的清理。
 *
 * 三步：先 `GET` 扫描看清要删什么，再 `POST` 提交确认清单，最后 `GET` 任务轮询进度。
 * 删除是**不可逆**的，所以清单由扫描结果生成、服务端逐项复核（见 `library/image-prune.ts`）。
 *
 * 权限：三条接口都标了 `@AdminOnly()`——只有本机或管理码设备能调用。扫描本身只是
 * 列文件，但它是「删除」的前一步，也只服务于管理动作；写成声明式装饰器而不是往
 * `localOnly` 的路径表里加一行，改接口时不会漏（见 `decorators/admin-only.ts`）。
 */
@Singleton()
@Controller(ServerRoot.DATA)
export class ImagePruneController {
	/** 扫描：只读，不改任何数据 */
	@AdminOnly()
	@HttpMethod.Get('/images/unused')
	public async scan(@Context() ctx: Koa.Context) {
		const result = await scanUnusedImages();
		ctx.log.info(
			{
				event: 'image.prune.scanned',
				total: result.total,
				referenced: result.referenced,
				unused: result.items.length,
			},
			'Unused images scanned',
		);
		return ctx.Success(result);
	}

	/** 开始清理：立即返回任务快照，删除在后台进行 */
	@AdminOnly()
	@HttpMethod.Post('/images/unused/prune')
	@Validate(() => imagePruneSchema)
	public async prune(@Context() ctx: Koa.Context) {
		rateLimiter.consume('imagePrune');
		const { items } = ctx.request.body as ImagePruneInput;
		const job = startPrune(items);
		ctx.log.info({ event: 'image.prune.started', jobId: job.id, total: job.total }, 'Unused image prune started');
		return ctx.Success(job);
	}

	/** 任务进度：前端按 250ms 轮询，`state === 'done'` 即结束 */
	@AdminOnly()
	@HttpMethod.Get('/images/unused/prune/:jobId')
	public async job(@Context() ctx: Koa.Context, @Inject('jobId') jobId: string) {
		const job = findPruneJob(jobId);
		if (!job) {
			const message = '清理任务已过期，请重新扫描';
			throw new ApiError(Status.NotFound, message, message);
		}
		return ctx.Success(job);
	}
}
