import { Status } from '~shared/http-status';
import type { SeriesMergeResult } from '~types/videos';
import type Koa from 'koa';
import { Context, Controller, HttpMethod, Inject, Singleton } from 'koa-use-decorator-router';
import { ServerRoot } from '~shared/server-route-config';
import type { Season } from '~server/data/season';
import { Series } from '~server/data/series';
import { AdminOnly } from '~server/decorators/admin-only';
import { Validate } from '~server/decorators/validate';
import {
	seriesDateSchema,
	seriesDescriptionSchema,
	seriesMainSeasonSchema,
	seriesStatusSchema,
	seriesTitleSchema,
} from '~server/src/schema/series-fields';
import { seriesMergeSchema, mergedSeasonOrderSchema } from '~server/src/schema/series-merge';
import { bangumiImageDownloadSchema, imageOrderSchema } from '~server/src/schema/images';
import { downloadSubjectImages, normalizeDownloadInput } from '~server/src/integrations/bangumi/images';
import { rateLimiter } from '~server/src/security/rate-limit';
import { assertDiskSpace } from '~server/src/utils/disk';
import { seriesTypes } from '~shared/series-types';
import { hasSeasonProfile } from '~shared/season-profile';
import { ApiError } from '~server/src/error';

const minSeriesType = seriesTypes[0].id;
const maxSeriesType = seriesTypes[seriesTypes.length - 1].id;

@Singleton()
@Controller(ServerRoot.DATA)
export class SeriesController {
	/**
	 * 获取所有视频系列信息，包含季摘要（`seasonEntries`），不包含集信息。
	 */
	@HttpMethod.Get('/series')
	public async getSeries(@Context() ctx: Koa.Context) {
		const series = Promise.all((await Series.getAllSeries()).map((series) => series.getValueForIndex()));
		return ctx.Success(await series);
	}

	@HttpMethod.Post('/series/refresh')
	public async refreshSeries(@Context() ctx: Koa.Context) {
		await Series.updateSeries();
		ctx.log.info({ event: 'series.refreshed', scope: 'all' }, 'All series refreshed');
		return ctx.Success(await this.getSeries(ctx));
	}

	@HttpMethod.Post('/series/refresh/:seriesId')
	public async refreshSeriesById(@Context() ctx: Koa.Context, @Inject('seriesId') seriesId: string) {
		// 先确认目标存在，避免不存在的 ID 被刷新接口静默视为成功。
		await Series.getSeriesById(seriesId);
		await Series.updateSeries(seriesId);
		ctx.log.info({ event: 'series.refreshed', scope: 'single', seriesId }, 'Series refreshed');
		return ctx.Success();
	}

	@HttpMethod.Get('/series/:seriesId')
	public async getSeriesDetail(@Context() ctx: Koa.Context, @Inject('seriesId') seriesId: string) {
		const series = await Series.getSeriesById(seriesId);
		return ctx.Success(await series.getValue());
	}

	/**
	 * 把某个系列并入路径参数指定的主系列。
	 *
	 * 返回主系列与被并入系列的摘要：被并入系列可能自带成员（会一并转移），
	 * 前端需要据此同步两个实例的 `mergedIds`。
	 */
	@HttpMethod.Post('/series/:seriesId/merge')
	@Validate(() => seriesMergeSchema)
	public async mergeSeries(@Context() ctx: Koa.Context, @Inject('seriesId') seriesId: string) {
		const { memberId } = ctx.request.body as { memberId: string };
		const { main, member } = await Series.mergeSeries(memberId, seriesId);
		ctx.log.info({ event: 'series.merged', seriesId, memberId }, 'Series merged');
		const result: SeriesMergeResult = {
			main: await main.getValueOmitSeasons(),
			member: await member.getValueOmitSeasons(),
		};
		return ctx.Success(result);
	}

	/**
	 * 让某个系列从主系列的合并组中脱离。
	 *
	 * 只返回主系列：成员系列自身没有反向引用需要修改。
	 */
	@HttpMethod.Delete('/series/:seriesId/merge/:memberId')
	public async detachSeries(
		@Context() ctx: Koa.Context,
		@Inject('seriesId') seriesId: string,
		@Inject('memberId') memberId: string,
	) {
		const main = await Series.detachSeries(seriesId, memberId);
		ctx.log.info({ event: 'series.detached', seriesId, memberId }, 'Series detached');
		const result: SeriesMergeResult = { main: await main.getValueOmitSeasons() };
		return ctx.Success(result);
	}

	/**
	 * 覆盖合并组内季的最终顺序。
	 *
	 * 合并组里的季来自多个系列，单个系列的「移动到第 N 位」表达不了跨系列位置，
	 * 因此由前端提交完整的可见顺序；数据层校验 id 都属于该合并组后，把顺序记录在
	 * 主系列上，并把各系列自己的 `sort` 重编为该顺序里的子序。
	 */
	@HttpMethod.Put('/series/:seriesId/merge/seasons')
	@Validate(() => mergedSeasonOrderSchema)
	public async updateMergedSeasonOrder(@Context() ctx: Koa.Context, @Inject('seriesId') seriesId: string) {
		const { seasonIds } = ctx.request.body as { seasonIds: string[] };
		const series = await Series.getSeriesById(seriesId);
		const order = await series.rewriteMergedSeasonOrder(seasonIds);
		await series.waitDataSave();
		ctx.log.info(
			{ event: 'series.merge.seasons.reordered', seriesId, count: order.length },
			'Merged seasons reordered',
		);
		return ctx.Success(order);
	}

	/**
	 * 系列详情页可见图片的完整顺序（系列图 + 各季图 + 合并成员图）。
	 *
	 * 元素是绝对路径。数据层会回写主系列的 `mergedImageOrder`、每个系列与每个季自己的
	 * 图集子序；不属于可见集合的路径跳过。
	 */
	@HttpMethod.Put('/series/:seriesId/images/order')
	@Validate(() => imageOrderSchema)
	public async updateImageOrder(@Context() ctx: Koa.Context, @Inject('seriesId') seriesId: string) {
		const { images } = ctx.request.body as { images: string[] };
		const series = await Series.getSeriesById(seriesId);
		const order = await series.updateImageOrder(images);
		await series.waitDataSave();
		ctx.log.info({ event: 'series.images.reordered', seriesId, count: order.length }, 'Series images reordered');
		return ctx.Success(order);
	}

	/**
	 * 兼容旧入口：合并组图片顺序已并入统一图序，保留路由只为不让旧前端 404。
	 *
	 * @deprecated 使用 `PUT /series/:seriesId/images/order`
	 */
	@HttpMethod.Put('/series/:seriesId/merge/images')
	@Validate(() => imageOrderSchema)
	public async updateMergedImageOrder(@Context() ctx: Koa.Context, @Inject('seriesId') seriesId: string) {
		const { images } = ctx.request.body as { images: string[] };
		const series = await Series.getSeriesById(seriesId);
		const order = await series.updateImageOrder(images);
		await series.waitDataSave();
		ctx.log.info(
			{ event: 'series.merge.images.reordered', seriesId, count: order.length },
			'Merged images reordered',
		);
		return ctx.Success(order);
	}

	/**
	 * 列出 `.img/` 里的图片文件与引用情况。
	 *
	 * 枚举目录而不是读 `Series.images`：图片选择器的「已有图片」需要看到未引用文件。
	 */
	/**
	 * `.img` 文件清单与引用情况。
	 *
	 * 消费方只有图片选择器与新建抽屉（都在电脑端），所以只给本机与管理设备：
	 * 只读设备看到它只是多知道了一层磁盘文件名。
	 */
	@AdminOnly()
	@HttpMethod.Get('/series/:seriesId/images')
	public async getSeriesImages(@Context() ctx: Koa.Context, @Inject('seriesId') seriesId: string) {
		const series = await Series.getSeriesById(seriesId);
		return ctx.Success(await series.getImageLibrary());
	}

	/**
	 * 批量下载 Bangumi 封面并入库。
	 *
	 * 串行、单张失败不影响其余；`created / skipped / failed` 三组由前端分别展示。
	 * 只写文件，不改任何图集引用——引用由随后的一次 `apply` 连同资料一起写入，
	 * 这样「下载成功但用户取消同步」只会留下几个未被引用的文件，不会污染图集。
	 */
	@HttpMethod.Post('/series/:seriesId/images/download')
	@Validate(() => bangumiImageDownloadSchema)
	public async downloadBangumiImages(@Context() ctx: Koa.Context, @Inject('seriesId') seriesId: string) {
		const { subjectIds, sizes } = ctx.request.body as { subjectIds: number[]; sizes: string[] };
		const input = normalizeDownloadInput(subjectIds, sizes);
		// 一次能拉十几张图、每张都可能来自海外 CDN：先按动作限流，再确认磁盘还够用。
		// 两步失败都是 4xx，且都发生在发请求之前——不消耗上游流量、不留下半个文件。
		rateLimiter.consume('imageDownload', seriesId);
		const series = await Series.getSeriesById(seriesId);
		await assertDiskSpace(series.getDirectory());
		const result = await downloadSubjectImages(series, input.subjectIds, input.sizes);
		ctx.log.info(
			{
				event: 'series.images.downloaded',
				seriesId,
				subjectIds: input.subjectIds,
				sizes: input.sizes,
				created: result.created.length,
				skipped: result.skipped.length,
				failed: result.failed.length,
			},
			'Bangumi images downloaded',
		);
		return ctx.Success(result);
	}

	/**
	 * 系列资料里**除标题之外**四项的写入目标。
	 *
	 * 有主季 → 写主季（系列字段是它的投影，读到的就是刚写的值）；
	 * 没有主季 → 写系列自身字段（老数据与「还没绑任何条目」的系列，编辑就是改源数据）。
	 *
	 * **标题不走这里**：系列标题与季标题互相独立，`updateSeriesTitle()` 一律写系列自身。
	 *
	 * 两者互斥且由同一个指针决定，所以永远不会出现「一份资料写两处」：
	 * 主季一旦绑定，系列自身字段就退化成删除主季后的回退值，不再被写。
	 *
	 * 主季可能指向合并成员的季：那时写的是**另一个系列目录下的季**，两个系列各存各的资料，
	 * 提交后会重新读当前系列的投影（`getValueOmitSeasons()`）。
	 */
	private async profileTarget(series: Series) {
		return await series.getMainSeason();
	}

	@HttpMethod.Put('/series/:seriesId/main-season')
	@Validate(() => seriesMainSeasonSchema)
	public async updateSeriesMainSeason(@Context() ctx: Koa.Context, @Inject('seriesId') seriesId: string) {
		const { seasonId } = ctx.request.body as { seasonId: string };
		// 切换器的产品约束放在这里：候选必须是**有资料可投影**的季，切过去页头才有变化。
		// 不校验 `subjectIds`——季资料可以是同步来的，也可以是用户手填的；绑定与否只决定能不能再同步。
		// 数据层不拦这一条——新建系列时首季可能还没有任何资料，但它本来就是系列资料的真实来源。
		//
		// 归属范围是「这个页面上能看到的季」：本系列的季，或合并成员系列的季
		// （合并只是展示聚合，两个系列各存各的资料；把成员的季设为主季时，
		// 资料仍写回那个季自己的文件，见 `Series.getMainSeason()`）。
		const current = await Series.getSeriesById(seriesId);
		const target = await Series.getSeasonById(seasonId).catch(() => null);
		if (!target || !(await current.ownsSeason(target))) {
			const message = '主季必须是本系列或合并组内的季';
			throw new ApiError(Status.Failed, message, message);
		}
		const [description, date, types, status] = await Promise.all([
			target.description,
			target.date,
			target.types,
			target.status,
		]);
		// 判据与投影共用同一份（`shared/season-profile.ts`）：列进下拉就等于切完页头会变。
		// **标题不参与判定**：标题是系列自己的字段，不随主季走；只有标题的季切过去什么都不会变。
		if (!hasSeasonProfile({ description, date, types, status })) {
			const message = '主季必须有资料（简介、日期、类型或状态至少填一项）';
			throw new ApiError(Status.Failed, message, message);
		}
		const series = await this.commitSeries(ctx, seriesId, (item) => item.setMainSeason(seasonId), {
			event: 'series.main-season.updated',
			message: 'Series main season updated',
			details: { seasonId },
		});
		// 返回投影后的系列摘要：前端切换完立即刷新页头，不需要再拉一次详情。
		return ctx.Success(await series.getValueOmitSeasons());
	}

	@HttpMethod.Put('/series/:seriesId/title')
	@Validate(() => seriesTitleSchema)
	public async updateSeriesTitle(@Context() ctx: Koa.Context, @Inject('seriesId') seriesId: string) {
		const { title } = ctx.request.body as { title: string };
		const series = await this.commitSeries(
			ctx,
			seriesId,
			async (series) => {
				// 标题永远写系列自身，不转发给主季：两者互相独立，
				// 改系列名不该改到某一季的标题上（合并成员的季尤其如此）。
				await series.updateTitle(title);
			},
			{
				event: 'series.title.updated',
				message: 'Series title updated',
				details: { title },
			},
		);
		// 空标题会被数据层还原为系列目录名；返回实际值供前端同步。
		return ctx.Success(await series.title);
	}

	@HttpMethod.Put('/series/:seriesId/description')
	@Validate(() => seriesDescriptionSchema)
	public async updateSeriesDescription(@Context() ctx: Koa.Context, @Inject('seriesId') seriesId: string) {
		const { description } = ctx.request.body as { description: string };
		await this.commitSeries(
			ctx,
			seriesId,
			async (series) => {
				const season = await this.profileTarget(series);
				if (season) {
					await season.updateProfile({ description });
				} else {
					await series.updateDescription(description);
				}
			},
			{
				event: 'series.description.updated',
				message: 'Series description updated',
			},
		);
		return ctx.Success();
	}

	@HttpMethod.Put('/series/:seriesId/date')
	@Validate(() => seriesDateSchema)
	public async updateSeriesDate(@Context() ctx: Koa.Context, @Inject('seriesId') seriesId: string) {
		const { year, month } = ctx.request.body as { year: number; month: number };
		await this.commitSeries(
			ctx,
			seriesId,
			async (series) => {
				const season = await this.profileTarget(series);
				if (season) {
					await season.updateProfile({ date: { year, month } });
				} else {
					await series.updateDate(year, month);
				}
			},
			{
				event: 'series.date.updated',
				message: 'Series date updated',
				details: { year, month },
			},
		);
		return ctx.Success();
	}

	@HttpMethod.Delete('/series/:seriesId/date')
	public async removeSeriesDate(@Context() ctx: Koa.Context, @Inject('seriesId') seriesId: string) {
		await this.commitSeries(
			ctx,
			seriesId,
			async (series) => {
				const season = await this.profileTarget(series);
				if (season) {
					await season.updateProfile({ date: null });
				} else {
					await series.removeDate();
				}
			},
			{
				event: 'series.date.deleted',
				message: 'Series date deleted',
			},
		);
		return ctx.Success();
	}

	@HttpMethod.Put('/series/:seriesId/status')
	@Validate(() => seriesStatusSchema)
	public async updateSeriesStatus(@Context() ctx: Koa.Context, @Inject('seriesId') seriesId: string) {
		const { status } = ctx.request.body as { status: number };
		await this.commitSeries(
			ctx,
			seriesId,
			async (series) => {
				const season = await this.profileTarget(series);
				if (season) {
					await season.updateProfile({ status });
				} else {
					await series.updateStatus(status);
				}
			},
			{
				event: 'series.status.updated',
				message: 'Series status updated',
				details: { status },
			},
		);
		return ctx.Success();
	}

	@HttpMethod.Delete('/series/:seriesId/status')
	public async deleteSeriesStatus(@Context() ctx: Koa.Context, @Inject('seriesId') seriesId: string) {
		await this.commitSeries(
			ctx,
			seriesId,
			async (series) => {
				const season = await this.profileTarget(series);
				if (season) {
					// 0 是「未设置」哨兵，投影层据此回落系列默认值
					await season.updateProfile({ status: 0 });
				} else {
					await series.updateStatus(0);
				}
			},
			{
				event: 'series.status.deleted',
				message: 'Series status deleted',
			},
		);
		return ctx.Success();
	}

	@HttpMethod.Put('/series/:seriesId/types/:operation')
	@Validate((z) => z.object({ types: z.array(z.number().int().min(minSeriesType).max(maxSeriesType)) }))
	public async updateSeriesTypes(
		@Context() ctx: Koa.Context,
		@Inject('seriesId') seriesId: string,
		@Inject('operation', validateOperation) operation: 'add' | 'remove' | 'set',
	) {
		const { types } = ctx.request.body as { types: number[] };
		const series = await Series.getSeriesById(seriesId);
		const season = await this.profileTarget(series);
		if (season) {
			const current = await season.types;
			if (operation === 'add') {
				await season.updateProfile({ types: [...current, ...types] });
			} else if (operation === 'remove') {
				await season.updateProfile({ types: current.filter((type) => !types.includes(type)) });
			} else if (operation === 'set') {
				await season.updateProfile({ types });
			}
		} else if (operation === 'add') {
			await series.addTypes(types);
		} else if (operation === 'remove') {
			await series.removeTypes(types);
		} else if (operation === 'set') {
			await series.updateTypes(types);
		}
		await (season?.getSeries() ?? series).waitDataSave();
		ctx.log.info(
			{ event: 'series.types.updated', seriesId, operation, count: types.length },
			'Series types updated',
		);
		return ctx.Success();
	}

	@HttpMethod.Put('/series/:seriesId/images/:operation')
	@Validate((z) => z.object({ images: z.array(z.string().min(1)) }))
	public async updateSeriesImages(
		@Context() ctx: Koa.Context,
		@Inject('seriesId') seriesId: string,
		@Inject('operation', validateOperation) operation: 'add' | 'remove' | 'set',
	) {
		const { images } = ctx.request.body as { images: string[] };
		const series = await Series.getSeriesById(seriesId);
		if (operation === 'add') {
			await series.addImages(images);
		} else if (operation === 'remove') {
			await series.removeImages(images);
		} else if (operation === 'set') {
			// `set` 的入参是「最终图集」。空数组是明确的「一张都不留」：
			// `updateImages()` 把空数组当成「没给有效值」直接跳过，接口会返回 200
			// 但一个字都没写，前端乐观置空后一刷新旧图集又回来（静默不保存）。
			// 这里走严格版的 `replaceImages()`，空数组按清空处理。
			if (images.length) {
				await series.updateImages(images);
			} else {
				await series.replaceImages([]);
			}
		}
		await series.waitDataSave();
		ctx.log.info(
			{ event: 'series.images.updated', seriesId, operation, count: images.length },
			'Series images updated',
		);
		return ctx.Success();
	}

	/**
	 * 字段写入的公共流程：取实体 → 写入 → 等待落盘 → 记日志。
	 *
	 * 六个字段端点原先各自重复这段流程，漏任何一步都会出现「接口已返回但未落盘」
	 * 或「改了却没有日志」。集中到一处后，字段处理器只描述写入动作与日志内容，
	 * 需要返回写入结果的端点（如标题）直接使用返回的实体实例。
	 */
	private async commitSeries(
		ctx: Koa.Context,
		seriesId: string,
		apply: (series: Series) => Promise<void>,
		log: { event: string; message: string; details?: Record<string, unknown> },
	) {
		const series = await Series.getSeriesById(seriesId);
		await apply(series);
		await series.waitDataSave();
		ctx.log.info({ event: log.event, seriesId, ...log.details }, log.message);
		return series;
	}
}

function validateOperation(param: string) {
	if (!['add', 'remove', 'set'].includes(param)) {
		throw new ApiError(Status.Failed, 'operation 参数必须是 add, remove, 或 set');
	}
	return param;
}
