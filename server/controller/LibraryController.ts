import type Koa from 'koa';
import { isUndefined } from '@wang-yige/utils';
import { Context, Controller, HttpMethod, Singleton } from 'koa-use-decorator-router';
import { Status } from '~shared/http-status';
import { ServerRoot } from '~shared/server-route-config';
import { Common } from '~server/data/common';
import { ApiError } from '~server/src/error';
import { NotFoundError } from '~server/src/error/notFound';
import { readIdMap } from '~server/src/library/id-map';
import { AdminOnly } from '~server/decorators/admin-only';
import { formatValidationMessage, Validate } from '~server/decorators/validate';
import { libraryCreateSeasonSchema, libraryCreateSeriesSchema } from '~server/src/schema/library-create';
import { trashDeleteSchema } from '~server/src/schema/library-trash';
import { deleteTrash, listTrash } from '~server/src/library/trash';
import {
	createSeason,
	createSeries,
	listLibraryEntries,
	listLibraryRoots,
	type SeasonCreateInput,
	type SeriesCreateInput,
} from '~server/src/library/create';
import { rateLimiter } from '~server/src/security/rate-limit';

/**
 * 库级接口。
 *
 * `.data` 对 HTTP 一律不可读写，唯一例外是 id 映射：它是哈希表，不含路径与文件名，
 * 泄漏无风险，而前端要用它把旧历史/收藏/进度接到新 id 上。**不要**在这里加"读库文件"
 * 或"写备份"之类的接口——那类能力只能落在 CLI。
 *
 * 新建系列 / 季是这条规则的**唯一正当写入**：它建的是用户自己的媒体目录（不是 `.data`），
 * 并且目录名必须经过 `resolveCreateTarget()` 的名称策略与父目录授权，调用方给不出绝对路径。
 */
@Singleton()
@Controller(ServerRoot.DATA)
export class LibraryController {
	@HttpMethod.Get('/library/id-map')
	public async getIdMap(@Context() ctx: Koa.Context) {
		const map = await readIdMap(await Common.getDirectories());
		if (!map) {
			throw new NotFoundError('No Id Map', '尚未生成 id 映射：旧库由一次性迁移脚本产出 idmap.json', 'text/plain');
		}
		return ctx.Success(map);
	}

	/**
	 * 允许根目录列表（只读）。
	 *
	 * 新建抽屉必须先选「在哪个根下创建」，而目录白名单本来只由 CLI / 设置页写。
	 * 返回的是**绝对路径**，且新建抽屉只在电脑端可用，所以这条读接口只给本机与管理设备。
	 */
	@AdminOnly()
	@HttpMethod.Get('/library/roots')
	public async getRoots(@Context() ctx: Koa.Context) {
		return ctx.Success(listLibraryRoots(await Common.getDirectories()));
	}

	/**
	 * 某个根目录下已有的系列与目录名（只读）。
	 *
	 * 新建抽屉用它在**提交前**判重，并让「系列目录名」可以直接选一个已有系列
	 * （往它里面加一季，而不是建一个撞名的空壳）。返回的是片库目录结构，同样只给
	 * 本机与管理设备——只读设备没有消费方，看见它只是多暴露一层磁盘布局。
	 */
	@AdminOnly()
	@HttpMethod.Get('/library/entries')
	public async getEntries(@Context() ctx: Koa.Context) {
		const raw = ctx.query.rootIndex;
		const rootIndex = typeof raw === 'string' ? Number(raw) : Number.NaN;
		if (!Number.isInteger(rootIndex) || rootIndex < 0) {
			const message = 'rootIndex 必须是非负整数';
			throw new ApiError(Status.Failed, message, message);
		}
		return ctx.Success(await listLibraryEntries(rootIndex));
	}

	/**
	 * 回收目录总览（只读）。
	 *
	 * 换源下来的旧片源都在 `<库根>/.trash/episodes`，没有任何界面能看到它们——
	 * 用户只能去资源管理器翻隐藏目录。这条接口按库根列出文件名、大小与时间，
	 * 供设置页的「回收站」清理。`@AdminOnly()`：只给本机与管理设备。
	 */
	@AdminOnly()
	@HttpMethod.Get('/library/trash')
	public async getTrash(@Context() ctx: Koa.Context) {
		return ctx.Success(await listTrash());
	}

	/**
	 * 删除回收目录里的文件。
	 *
	 * 参数走**查询串**（`?root=<库根>&names=<文件名>`，`names` 可重复），不走请求体：
	 * `koa-body` 默认不解析 `DELETE` 的 body，为一个接口把 `DELETE` 加进 `parsedMethods`
	 * 会让全局请求体解析行为跟着变。文件名由前端 `encodeURIComponent`，批量时按 20 个
	 * 一批发送（URL 有长度上限）。
	 *
	 * `names` 缺省 = 清空该根（目录本身保留）；显式传空数组 = 一个都不删。
	 * 删除只发生在 `.trash/episodes` 第一层的
	 * 普通文件上：路径由服务端拼、文件名必须是纯 basename，链接与子目录一律跳过。
	 * `localOnly()` 已覆盖 `DELETE /data/**`，手机与只读设备会先被拦下。
	 */
	@AdminOnly()
	@HttpMethod.Delete('/library/trash')
	public async clearTrash(@Context() ctx: Koa.Context) {
		const query = ctx.query as { root?: string; names?: string | string[] };
		const rawNames = query.names;
		const names = isUndefined(rawNames) ? void 0 : Array.isArray(rawNames) ? rawNames : [rawNames];
		const parsed = trashDeleteSchema.safeParse({ root: query.root, names });
		if (!parsed.success) {
			throw new ApiError(Status.Failed, formatValidationMessage(parsed.error.issues));
		}
		const result = await deleteTrash(parsed.data.root, parsed.data.names);
		ctx.log.info(
			{
				event: 'library.trash.deleted',
				root: parsed.data.root,
				deleted: result.deleted,
				freed: result.freed,
			},
			'Trash cleaned',
		);
		return ctx.Success(result);
	}

	/**
	 * 新建系列（连带首季）。
	 *
	 * 限流在建目录之前：上限是 10 分钟 10 次，正常用户连建两季不会被拦，
	 * 脚本反复建才会 429——而每个系列都会留下目录与库记录，重复点击没有幂等可言。
	 */
	@HttpMethod.Post('/library/series')
	@Validate(() => libraryCreateSeriesSchema)
	public async createSeries(@Context() ctx: Koa.Context) {
		const input = ctx.request.body as unknown as SeriesCreateInput;
		rateLimiter.consume('createSeries');
		const result = await createSeries(input, (message) =>
			ctx.log.warn({ event: 'library.create.rollback' }, message),
		);
		ctx.log.info(
			{
				event: 'library.series.created',
				seriesId: result.series.id,
				seasonId: result.season.id,
				rootIndex: input.rootIndex,
				subjectIds: input.season.subjectIds,
				warnings: result.warnings.length,
			},
			'Library series created',
		);
		return ctx.Success(result);
	}

	/** 新建季：目录固定在所属系列下，`seriesId` 来自详情页 */
	@HttpMethod.Post('/library/season')
	@Validate(() => libraryCreateSeasonSchema)
	public async createSeason(@Context() ctx: Koa.Context) {
		const { seriesId, ...season } = ctx.request.body as unknown as SeasonCreateInput & { seriesId: string };
		rateLimiter.consume('createSeason');
		const result = await createSeason(seriesId, season, (message) =>
			ctx.log.warn({ event: 'library.create.rollback' }, message),
		);
		ctx.log.info(
			{
				event: 'library.season.created',
				seriesId,
				seasonId: result.season.id,
				subjectIds: season.subjectIds,
				warnings: result.warnings.length,
			},
			'Library season created',
		);
		return ctx.Success(result);
	}
}
