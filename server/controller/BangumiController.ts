import type Koa from 'koa';
import { Context, Controller, HttpMethod, Inject, Singleton } from 'koa-use-decorator-router';
import { ServerRoot } from '~shared/server-route-config';
import { Series } from '~server/data/series';
import { Validate } from '~server/decorators/validate';
import { bangumiApplySchema, bangumiMatchSchema, bangumiPreviewSchema } from '~server/src/schema/bangumi-sync';
import {
	applyChangeSet,
	normalizeHint,
	readLocalSeasons,
	runMatch,
	runPreview,
} from '~server/src/integrations/bangumi/sync';
import { normalizeBangumiSearchPages } from '~shared/bangumi-search';
import { hintLimiter } from '~server/src/integrations/bangumi/hint-limit';
import {
	clearSearchProgress,
	readSearchProgress,
	recordSearchProgress,
} from '~server/src/integrations/bangumi/progress';
import type { ApplyInput, LocalSeasonInput, SeasonMappingInput } from '~server/src/integrations/bangumi/sync';

/**
 * Bangumi 数据同步。
 *
 * 三段式接口，前两段只读、最后一段才写库，保证「抓取 → 预览 → 确认保存」的流程
 * 不会因为中途失败留下半套数据：
 * - `match`：搜索并给出季与条目的建议，人工可改；
 * - `preview`：按确认后的映射生成 changeSet，人工可勾选；
 * - `apply`：校验后写入。
 *
 * **同步范围与详情页一致：主系列 + 被合并的成员系列。** 季可能来自其中任何一个，
 * 只处理主系列会让成员的季永远拿不到 Bangumi 的标题与排序。
 *
 * 系列标题、描述、日期、状态直接读接口；季/集顺序、集标题与类型标签才需要整合。
 */
@Singleton()
@Controller(ServerRoot.DATA)
export class BangumiController {
	@HttpMethod.Post('/series/:seriesId/bangumi/match')
	@Validate(() => bangumiMatchSchema)
	public async match(@Context() ctx: Koa.Context, @Inject('seriesId') seriesId: string) {
		const { hint, searchPages, memberKeywords } = (ctx.request.body ?? {}) as {
			hint?: string;
			searchPages?: number;
			memberKeywords?: string[];
		};
		const instruction = normalizeHint(hint);
		const pages = normalizeBangumiSearchPages(searchPages);
		// 默认只搜主系列（标题 + 目录名）；成员标题由用户逐个勾选，交集在编排层做
		const selectedMembers = Array.isArray(memberKeywords) ? memberKeywords : [];
		// 只有真的带说明才计数：首次匹配和「什么都不改再来一次」不该占用户的额度
		if (instruction) {
			hintLimiter.consume(seriesId);
		}
		const group = await this.mergeGroup(await Series.getSeriesById(seriesId));
		const series = group[0]!;
		const [seriesName, seriesTitle, seasons, memberTitles] = await Promise.all([
			series.getSeriesName(),
			series.title,
			readLocalSeasons(group),
			Promise.all(group.slice(1).map((member) => member.title)),
		]);
		const result = await this.runWithProgress(seriesId, () =>
			runMatch(seriesName, seriesTitle, seasons, memberTitles, {
				hint: instruction,
				pages,
				memberKeywords: selectedMembers,
				onProgress: (event) => recordSearchProgress(seriesId, event),
			}),
		);
		ctx.log.info(
			{
				event: 'series.bangumi.matched',
				seriesId,
				members: memberTitles.length,
				seasons: seasons.length,
				candidates: result.candidates.length,
				// 页数记下来：候选数异常时先看是用户只查了一页，还是上游结果变了
				searchPages: pages,
				// 合并成员的标题有几个参与了搜索：候选偏少时先确认是不是一个都没勾
				memberKeywords: selectedMembers.length,
				// 只记「有没有补充说明」，提示词正文不进日志
				hinted: Boolean(instruction),
			},
			'Bangumi match finished',
		);
		return ctx.Success({ ...result, seriesId });
	}

	@HttpMethod.Post('/series/:seriesId/bangumi/preview')
	@Validate(() => bangumiPreviewSchema)
	public async preview(@Context() ctx: Koa.Context, @Inject('seriesId') seriesId: string) {
		const { seasons: mapping, hint } = ctx.request.body as unknown as {
			seasons: SeasonMappingInput[];
			hint?: string;
		};
		const instruction = normalizeHint(hint);
		// 带说明的预览会跳过规则、每季都调一次模型，同样计入额度
		if (instruction) {
			hintLimiter.consume(seriesId);
		}
		const group = await this.mergeGroup(await Series.getSeriesById(seriesId));
		const seasons = await readLocalSeasons(group);
		const result = await runPreview(mapping, seasons, instruction);
		ctx.log.info(
			{
				event: 'series.bangumi.previewed',
				seriesId,
				seasons: result.seasons.length,
				hinted: Boolean(instruction),
			},
			'Bangumi preview generated',
		);
		return ctx.Success({ ...result, seriesId });
	}

	@HttpMethod.Post('/series/:seriesId/bangumi/apply')
	@Validate(() => bangumiApplySchema)
	public async apply(@Context() ctx: Koa.Context, @Inject('seriesId') seriesId: string) {
		const input = ctx.request.body as ApplyInput;
		const group = await this.mergeGroup(await Series.getSeriesById(seriesId));
		const applied = await applyChangeSet(group, input);
		ctx.log.info(
			{
				event: 'series.bangumi.applied',
				seriesId,
				fields: applied.series,
				seasons: applied.seasons.length,
				episodes: applied.seasons.reduce((total, item) => total + item.episodes, 0),
			},
			'Bangumi data applied',
		);
		return ctx.Success(applied);
	}

	/**
	 * 当前匹配的检索进度。
	 *
	 * `match` 是同步请求，中间状态只能轮询：还没开始或已经结束都返回 `null`。
	 * 纯读、无副作用，也不打日志——前端 700ms 轮一次，记日志会把日志刷满。
	 */
	@HttpMethod.Get('/series/:seriesId/bangumi/match/progress')
	public async matchProgress(@Context() ctx: Koa.Context, @Inject('seriesId') seriesId: string) {
		return ctx.Success(readSearchProgress(seriesId));
	}

	/**
	 * 跑一次匹配并在结束后清掉进度。
	 *
	 * 清除放在 `finally`：失败时前端会立刻停轮询，但残留的状态会让下一次
	 * 打开对话框先看到上一轮的「第 2/3 页」，所以不能只在成功路径清。
	 */
	private async runWithProgress<T>(seriesId: string, task: () => Promise<T>): Promise<T> {
		try {
			return await task();
		} finally {
			clearSearchProgress(seriesId);
		}
	}

	/**
	 * 主系列与被合并的成员系列，主系列在首位。
	 *
	 * 悬空 id（成员已被删除）直接跳过：数据层的规范化会在下次扫描清理，
	 * 这里不该让一条失效引用把整个同步流程拦下来。
	 */
	private async mergeGroup(series: Series): Promise<Series[]> {
		const ids = await series.mergedIds;
		if (!ids.length) {
			return [series];
		}
		const members = await Promise.all(
			ids.map(async (id) => {
				try {
					return await Series.getSeriesById(id);
				} catch {
					return null;
				}
			}),
		);
		return [series, ...members.filter((item): item is Series => !!item)];
	}
}
