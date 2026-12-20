import type Koa from 'koa';
import { Context, Controller, HttpMethod, Inject, Singleton } from 'koa-use-decorator-router';
import { Status } from '~shared/http-status';
import { ServerRoot } from '~shared/server-route-config';
import { Series } from '~server/data/series';
import { Validate } from '~server/decorators/validate';
import { searchMikan } from '~server/src/integrations/mikan/search';
import { resolveMikanSource } from '~server/src/integrations/mikan/resolve';
import { rateLimiter } from '~server/src/security/rate-limit';
import { ApiError } from '~server/src/error';
import { sourceResolveSchema, sourceSearchSchema } from '~server/src/schema/source';

/**
 * 新增视频的「从网络获取」数据来源。
 *
 * 搜索只返回条目列表（不含磁力）；补全同一番剧其它字幕组时，服务端会访问关键词 RSS、
 * 首条条目页、番剧 RSS、番剧页与各字幕组 RSS（有 10 分钟缓存）。磁力等用户点
 * 「复制磁力 / 迅雷下载」时才解析（`/sources/resolve`）。
 *
 * 挂在 `/data` 下，自动继承 `localOnly` 与 CSRF：手机配了管理码可用，只读设备不可用。
 * 搜索是外部请求，单独计数——抽屉首屏就会发一次，上限比创建动作宽，但脚本连刷仍会停。
 */
@Singleton()
@Controller(ServerRoot.DATA)
export class SourceController {
	/**
	 * 按季搜索资源；关键词留空时用季标题兜底。
	 *
	 * 目标季必须存在：搜索结果要落到某一季上，脱离季就没有「该搜哪个名字」的依据。
	 * 返回完整搜索结果（条目、覆盖范围、站点字幕组列表）；站点单次 RSS 最多 100 条，
	 * 前端据 `limited` 提示。
	 */
	@HttpMethod.Post('/season/:seasonId/source/search')
	@Validate(() => sourceSearchSchema)
	public async search(@Context() ctx: Koa.Context, @Inject('seasonId') seasonId: string) {
		const body = ctx.request.body as { keyword?: string };
		const season = await Series.getSeasonById(seasonId);
		const keyword = body.keyword?.trim() || (await season.title);
		if (!keyword) {
			// 标题为空且没给关键词时无法搜：让用户补一个，而不是拿空串去问上游
			const message = '这一季还没有标题，请先填标题或直接输入关键词';
			throw new ApiError(Status.Failed, message, message);
		}

		rateLimiter.consume('sourceSearch', seasonId);
		const result = await searchMikan(keyword);
		ctx.log.info(
			{
				event: 'source.search.completed',
				provider: result.provider,
				seasonId,
				host: result.host,
				count: result.items.length,
				bangumiId: result.bangumiId ?? null,
				scopes: result.scopes,
			},
			'Source search completed',
		);
		return ctx.Success(result);
	}

	/**
	 * 条目页 → 磁力（按需解析，结果缓存 10 分钟）。
	 *
	 * 入参只有 `providerId + hash`：地址由服务端按白名单自己拼，客户端给不了 URL。
	 * 页面抓不到时返回只含 `xt` 的磁力（`source: 'hash'`），仍可复制，但前端要提示
	 * 「未取到 tracker，可能影响下载速度」。
	 */
	@HttpMethod.Post('/sources/resolve')
	@Validate(() => sourceResolveSchema)
	public async resolve(@Context() ctx: Koa.Context) {
		const { hash } = ctx.request.body as { providerId: 'mikan'; hash: string };
		rateLimiter.consume('sourceSearch');
		const result = await resolveMikanSource(hash);
		ctx.log.info(
			{
				event: 'source.resolved',
				provider: 'mikan',
				hash: hash.slice(0, 8),
				source: result.source,
				publishGroupId: result.publishGroup?.id ?? null,
			},
			'Source resolved',
		);
		return ctx.Success(result);
	}
}
