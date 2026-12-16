import type Koa from 'koa';
import { Context, Controller, HttpMethod, Inject, Singleton } from 'koa-use-decorator-router';
import { ServerRoot } from '~shared/server-route-config';
import { Status } from '~shared/http-status';
import { Series } from '~server/data/series';
import { Validate } from '~server/decorators/validate';
import { ApiError } from '~server/src/error';
import {
	bangumiApplySchema,
	bangumiMatchSchema,
	bangumiPreviewSchema,
	seasonBangumiApplySchema,
	seasonBangumiMatchSchema,
	seasonBangumiPreviewSchema,
} from '~server/src/schema/bangumi-sync';
import {
	applyChangeSet,
	normalizeHint,
	pickSeasonPreview,
	readLocalSeasons,
	readSeasonInput,
	runMatch,
	runPreview,
} from '~server/src/integrations/bangumi/sync';
import { normalizeBangumiSearchPages } from '~shared/bangumi-search';
import { hintLimiter } from '~server/src/integrations/bangumi/hint-limit';
import { clearSearchProgress, recordSearchProgress } from '~server/src/integrations/bangumi/progress';
import type {
	ApplyInput,
	BangumiSearchCachePage,
	BangumiSubjectCacheEntry,
	SeasonMappingInput,
} from '~server/src/integrations/bangumi/sync';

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
		const { hint, searchPages, memberKeywords, customKeywords, searchCache } = (ctx.request.body ?? {}) as {
			hint?: string;
			searchPages?: number;
			memberKeywords?: string[];
			customKeywords?: string[];
			searchCache?: BangumiSearchCachePage[];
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
		// 可勾选的「额外关键词」= 合并成员系列的标题 + 本地季标题：
		// 「第一季」「第二季」单独搜没有意义，但和系列名一起能命中独立条目的续作/OVA。
		const keywordOptions = [
			...new Set(
				[...memberTitles, ...seasons.map((season) => season.title)]
					.map((value) => value.trim())
					.filter(Boolean),
			),
		];
		const result = await this.runWithProgress(seriesId, () =>
			runMatch(seriesName, seriesTitle, seasons, keywordOptions, {
				hint: instruction,
				pages,
				memberKeywords: selectedMembers,
				customKeywords,
				// 前端回传的已取回搜索页：命中关键词页不再请求 Bangumi，只重走模型分析
				searchCache,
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
		const {
			seasons: mapping,
			hint,
			subjectCache,
		} = ctx.request.body as unknown as {
			seasons: SeasonMappingInput[];
			hint?: string;
			subjectCache?: BangumiSubjectCacheEntry[];
		};
		const instruction = normalizeHint(hint);
		// 带说明的预览会跳过规则、每季都调一次模型，同样计入额度
		if (instruction) {
			hintLimiter.consume(seriesId);
		}
		const group = await this.mergeGroup(await Series.getSeriesById(seriesId));
		const seasons = await readLocalSeasons(group);
		// 重新对齐复用前端已取回的条目详情与剧集；只有新增条目缺失时才请求 Bangumi
		const result = await runPreview(mapping, seasons, instruction, subjectCache);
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
	 * 季级匹配：只搜这一季。
	 *
	 * 复用系列级流程，范围收窄到一个季；关键词与系列级同一口径——**默认只有主系列标题**，
	 * 再叠加用户手输的自定义关键词。不额外塞季标题与季目录名：季目录名多半就是「正片」
	 * 这种结构名，搜出去只会白白多一轮请求；季标题（「第一季」）单独搜也没有意义。
	 * 季级同样不接收成员关键词：范围只有这一季，把别的作品的候选拉进来只会让模型挑错。
	 */
	@HttpMethod.Post('/season/:seasonId/bangumi/match')
	@Validate(() => seasonBangumiMatchSchema)
	public async seasonMatch(@Context() ctx: Koa.Context, @Inject('seasonId') seasonId: string) {
		const { hint, searchPages, customKeywords, searchCache } = (ctx.request.body ?? {}) as {
			hint?: string;
			searchPages?: number;
			customKeywords?: string[];
			searchCache?: BangumiSearchCachePage[];
		};
		const instruction = normalizeHint(hint);
		const pages = normalizeBangumiSearchPages(searchPages);
		// 额度按季计：季级与系列级是两条独立入口，串行计数会互相抢额度
		if (instruction) {
			hintLimiter.consume(seasonId);
		}
		const season = await Series.getSeasonById(seasonId);
		const series = season.getSeries();
		const [seriesName, seriesTitle, local] = await Promise.all([
			series.getSeriesName(),
			series.title,
			readSeasonInput(season),
		]);
		const result = await this.runWithProgress(seasonId, () =>
			runMatch(seriesName, seriesTitle, [local], [], {
				hint: instruction,
				pages,
				customKeywords,
				searchCache,
				onProgress: (event) => recordSearchProgress(seasonId, event),
			}),
		);
		ctx.log.info(
			{
				event: 'season.bangumi.matched',
				seasonId,
				seriesId: series.getSeriesId(),
				files: local.episodes.length,
				candidates: result.candidates.length,
				searchPages: pages,
				hinted: Boolean(instruction),
			},
			'Bangumi season match finished',
		);
		return ctx.Success({ ...result, seriesId: series.getSeriesId(), seasonId });
	}

	/**
	 * 季级预览：只按这一季的映射生成 changeSet。
	 *
	 * 返回 `season` 而不是 `series`：季级同步不会写系列字段，把系列段带回去只会让调用方
	 * 误以为「顺手也能提交系列」。对齐、类型解析、集标题逻辑完全复用 `runPreview()`。
	 */
	@HttpMethod.Post('/season/:seasonId/bangumi/preview')
	@Validate(() => seasonBangumiPreviewSchema)
	public async seasonPreview(@Context() ctx: Koa.Context, @Inject('seasonId') seasonId: string) {
		const { subjectIds, hint, subjectCache } = ctx.request.body as unknown as {
			subjectIds: number[];
			hint?: string;
			subjectCache?: BangumiSubjectCacheEntry[];
		};
		const instruction = normalizeHint(hint);
		if (instruction) {
			hintLimiter.consume(seasonId);
		}
		const season = await Series.getSeasonById(seasonId);
		const local = await readSeasonInput(season);
		const result = await runPreview([{ seasonId, subjectIds }], [local], instruction, subjectCache);
		const picked = pickSeasonPreview(result, seasonId);
		ctx.log.info(
			{
				event: 'season.bangumi.previewed',
				seasonId,
				seriesId: season.getSeries().getSeriesId(),
				subjects: subjectIds.length,
				episodes: picked.season.episodes.length,
				hinted: Boolean(instruction),
			},
			'Bangumi season preview generated',
		);
		return ctx.Success({ ...picked, seriesId: season.getSeries().getSeriesId() });
	}

	/**
	 * 季级写入：只写这一季的资料、归属、集标题与顺序。
	 *
	 * 校验与写入完全走 `applyChangeSet()`（传「只含这一季所属系列」的组）：系列字段
	 * 因为请求体里没有 `series` 段而不会被写；并入目标要求同系列，因此组里只需要
	 * 这一个系列，不用展开合并组。
	 */
	@HttpMethod.Post('/season/:seasonId/bangumi/apply')
	@Validate(() => seasonBangumiApplySchema)
	public async seasonApply(@Context() ctx: Koa.Context, @Inject('seasonId') seasonId: string) {
		const { seasonId: bodySeasonId, ...patch } = ctx.request.body as { seasonId: string } & Record<string, unknown>;
		if (bodySeasonId !== seasonId) {
			// 路径与体里的季不一致，说明前端把两个季的资料串了，写下去就是改错季
			throw new ApiError(Status.Failed, `请求体里的季 ${bodySeasonId} 与路径 ${seasonId} 不一致`);
		}
		const season = await Series.getSeasonById(seasonId);
		const series = season.getSeries();
		const applied = await applyChangeSet([series], { seasons: [{ seasonId, ...patch }] });
		const item = applied.seasons[0];
		ctx.log.info(
			{
				event: 'season.bangumi.applied',
				seasonId,
				seriesId: series.getSeriesId(),
				fields: item?.profile ?? [],
				entry: item?.entry ?? false,
				episodes: item?.episodes ?? 0,
			},
			'Bangumi season data applied',
		);
		return ctx.Success({ ...item, seasonId });
	}

	/**
	 * 跑一次匹配并在结束后清掉进度。
	 *
	 * 清除放在 `finally`：失败时也会推一条「进度结束」，残留状态会让下一次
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
