import type Koa from 'koa';
import { Context, Controller, HttpMethod, Inject, Singleton } from 'koa-use-decorator-router';
import { ServerRoot } from '~shared/server-route-config';
import { Status } from '~shared/http-status';
import { Series } from '~server/data/series';
import type { Season } from '~server/data/season';
import { Validate } from '~server/decorators/validate';
import { ApiError } from '~server/src/error';
import { rateLimiter } from '~server/src/security/rate-limit';
import { coveredEpisodeNumbers } from '~server/src/library/slots';
import { buildSeasonSlotRows } from '~server/src/integrations/bangumi/sync';
import { seasonSortSchema, seasonTitleSchema } from '~server/src/schema/season-fields';
import { seasonEntrySchema, seasonProfileSchema } from '~server/src/schema/season-profile';
import { imageRefsSchema } from '~server/src/schema/images';

@Singleton()
@Controller(ServerRoot.DATA)
export class SeasonController {
	@HttpMethod.Get('/seasons/:seriesId')
	public async getSeasonsBySeriesId(@Context() ctx: Koa.Context, @Inject('seriesId') seriesId: string) {
		const series = await Series.getSeriesById(seriesId);
		const seasons = await Promise.all((await series.seasons).map((season) => season.getValue()));
		return ctx.Success(seasons);
	}

	@HttpMethod.Get('/season/:seasonId')
	public async getSeasonById(@Context() ctx: Koa.Context, @Inject('seasonId') seasonId: string) {
		const season = await Series.getSeasonById(seasonId);
		// `getValue()` 是异步的：不 await 会把 Promise 交给 Success，序列化成 `{}`
		return ctx.Success(await season.getValue());
	}

	@HttpMethod.Put('/season/:seasonId/sort')
	@Validate(() => seasonSortSchema)
	public async updateSeasonSort(@Context() ctx: Koa.Context, @Inject('seasonId') seasonId: string) {
		const { sort } = ctx.request.body as { sort: number };
		const season = await Series.getSeasonById(seasonId);
		await season.updateSort(sort);
		await season.waitDataSave();
		ctx.log.info({ event: 'season.sort.updated', seasonId, sort }, 'Season sort updated');
		return ctx.Success();
	}

	@HttpMethod.Put('/season/:seasonId/title')
	@Validate(() => seasonTitleSchema)
	public async updateSeasonTitle(@Context() ctx: Koa.Context, @Inject('seasonId') seasonId: string) {
		const { title } = ctx.request.body as { title: string };
		const season = await Series.getSeasonById(seasonId);
		await season.updateTitle(title);
		await season.waitDataSave();
		ctx.log.info({ event: 'season.title.updated', seasonId, title }, 'Season title updated');
		// 空标题会被数据层还原为默认标题，返回实际标题供前端同步。
		return ctx.Success(await season.title);
	}

	/**
	 * 覆盖季资料（字段可选，只写传入项）。
	 *
	 * 返回完整季 DTO，前端整体替换本地字段：同步确认页可能同时改多个字段，
	 * 逐字段回填容易漏；并发编辑采用最后写入生效（与系列字段端点一致）。
	 */
	@HttpMethod.Put('/season/:seasonId/profile')
	@Validate(() => seasonProfileSchema)
	public async updateSeasonProfile(@Context() ctx: Koa.Context, @Inject('seasonId') seasonId: string) {
		const patch = ctx.request.body as Parameters<Season['updateProfile']>[0];
		const season = await this.commitSeason(ctx, seasonId, (season) => season.updateProfile(patch), {
			event: 'season.profile.updated',
			message: 'Season profile updated',
			details: { fields: Object.keys(patch) },
		});
		return ctx.Success(await season.getValue());
	}

	/**
	 * 覆盖季图集（入参是 `.img/` 引用数组，空数组 = 解绑）。
	 *
	 * 与系列图集不同：任何不存在或不在本系列 `.img` 内的引用整次拒绝，不静默丢项。
	 */
	@HttpMethod.Put('/season/:seasonId/images')
	@Validate(() => imageRefsSchema)
	public async updateSeasonImages(@Context() ctx: Koa.Context, @Inject('seasonId') seasonId: string) {
		const { images } = ctx.request.body as { images: string[] };
		const season = await this.commitSeason(ctx, seasonId, (season) => season.updateImages(images), {
			event: 'season.images.updated',
			message: 'Season images updated',
			details: { count: images.length },
		});
		return ctx.Success(await season.getValue());
	}

	/** 设置 `asEntry` / `hostSeasonId`；两者互斥由数据层校验 */
	@HttpMethod.Put('/season/:seasonId/entry')
	@Validate(() => seasonEntrySchema)
	public async updateSeasonEntry(@Context() ctx: Koa.Context, @Inject('seasonId') seasonId: string) {
		const { asEntry, hostSeasonId } = ctx.request.body as { asEntry: boolean; hostSeasonId?: string };
		const season = await this.commitSeason(
			ctx,
			seasonId,
			(season) => season.updateEntry(asEntry, hostSeasonId ?? ''),
			{
				event: 'season.entry.updated',
				message: 'Season entry updated',
				details: { asEntry, hostSeasonId: hostSeasonId ?? '' },
			},
		);
		return ctx.Success(await season.getValue());
	}

	/**
	 * 按 Bangumi 条目补齐空集占位。
	 *
	 * 「以 Bangumi 存在的集数为准」：只对条目里真实存在的正片剧集建占位，不按 `eps` 估算。
	 * 已有文件的集号、已有占位、用户删掉的占位都不会重复补。这一步会出网，因此挂限流。
	 */
	@HttpMethod.Post('/season/:seasonId/slots/sync')
	public async syncSeasonSlots(@Context() ctx: Koa.Context, @Inject('seasonId') seasonId: string) {
		rateLimiter.consume('seasonSlots');
		const season = await Series.getSeasonById(seasonId);
		const subjectIds = await season.subjectIds;
		if (!subjectIds.length) {
			const message = '这一季还没有绑定 Bangumi 条目，无法确定集数';
			throw new ApiError(Status.Failed, message, message);
		}
		const rows = await buildSeasonSlotRows(subjectIds);
		// 文件已经覆盖的集号不算缺集：先扫一遍（同时会清掉被文件覆盖的旧占位）
		const covered = await coveredEpisodeNumbers(season);
		const added = await season.syncSlots(rows, covered);
		if (added.length) {
			await season.waitDataSave();
		}
		ctx.log.info(
			{
				event: 'season.slots.synced',
				seasonId,
				subjects: subjectIds.length,
				expected: rows.length,
				added: added.length,
			},
			'Season slots synced',
		);
		return ctx.Success({ added: added.length, expected: rows.length, slots: await season.getSlots() });
	}

	/**
	 * 删除一条空集占位。
	 *
	 * 这是「这一集我不准备下」的明确表达：集号会记进 `dismissedSlots`，下次同步不会补回来。
	 */
	@HttpMethod.Delete('/season/:seasonId/slots/:slotId')
	public async removeSeasonSlot(
		@Context() ctx: Koa.Context,
		@Inject('seasonId') seasonId: string,
		@Inject('slotId') slotId: string,
	) {
		const season = await this.commitSeason(
			ctx,
			seasonId,
			async (season) => {
				const removed = await season.removeSlot(slotId);
				if (!removed) {
					const message = '这条占位已经不存在，请刷新后重试';
					throw new ApiError(Status.NotFound, message, message);
				}
			},
			{ event: 'season.slot.removed', message: 'Season slot removed', details: { slotId } },
		);
		return ctx.Success({ slots: await season.getSlots() });
	}

	/**
	 * 季写入的公共流程：取实体 → 写入 → 等待落盘 → 记日志。
	 *
	 * 与 `SeriesController.commitSeries()` 同构；新增季写端点时复用它，
	 * 不要各自重复这四步（漏任何一步都会「接口已返回但未落盘」或「改了没日志」）。
	 */
	private async commitSeason(
		ctx: Koa.Context,
		seasonId: string,
		apply: (season: Season) => Promise<void>,
		log: { event: string; message: string; details?: Record<string, unknown> },
	) {
		const season = await Series.getSeasonById(seasonId);
		await apply(season);
		await season.waitDataSave();
		ctx.log.info(
			{ event: log.event, seasonId, seriesId: season.getSeries().getSeriesId(), ...log.details },
			log.message,
		);
		return season;
	}
}
