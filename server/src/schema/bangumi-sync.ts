import { z } from 'zod';
import { HINT_MAX_LENGTH } from '~shared/bangumi-hint';
import { BANGUMI_SEARCH_PAGES_MAX, BANGUMI_SEARCH_PAGES_MIN } from '~shared/bangumi-search';
import { isWritableSeriesStatus } from '~shared/series-status';
import { seriesTypes } from '~shared/series-types';

/**
 * Bangumi 同步接口参数。
 *
 * 结构与 `src/integrations/bangumi/sync.ts` 的 `SeasonMappingInput` / `ApplyInput` 一一对应；
 * 这里只做形状与范围校验，归属校验（季/集是否属于该系列）在编排层完成，因为需要读数据层。
 */
const minSeriesType = seriesTypes[0]!.id;
const maxSeriesType = seriesTypes[seriesTypes.length - 1]!.id;

/**
 * 用户的补充说明。
 *
 * 长度上限只是防呆：它会被原样塞进提示词，几万字的输入既贵又无意义。
 * 空字符串由 `normalizeHint()` 视为未填写，这里不做 min 校验，免得用户清空输入后提交报错。
 */
const hintField = z.string().trim().max(HINT_MAX_LENGTH).optional();

/**
 * 每个关键词最多查几页。
 *
 * 范围由共享常量决定（前端控件的 min/max 也是它），缺失时不传即可，编排层按默认 1 页处理。
 */
const searchPagesField = z
	.number()
	.int('搜索页数必须是整数')
	.min(BANGUMI_SEARCH_PAGES_MIN, `搜索页数不能小于 ${BANGUMI_SEARCH_PAGES_MIN}`)
	.max(BANGUMI_SEARCH_PAGES_MAX, `搜索页数不能大于 ${BANGUMI_SEARCH_PAGES_MAX}`)
	.optional();

/** `match` 允许不带体：前端首次检索只需要默认页数，`null` 与 `{}` 都算合法 */
export const bangumiMatchSchema = z
	.object({
		hint: hintField,
		// 额外纳入搜索的合并成员标题：按成员逐个勾选，服务端会与真实成员标题求交集。
		// 条数上限只是挡住异常大的数组——真实成员数远小于它，设得太紧会让「合并了很多季」
		// 的正常系列在勾选后直接 400
		memberKeywords: z.array(z.string().trim().min(1).max(HINT_MAX_LENGTH)).max(50).optional(),
		searchPages: searchPagesField,
	})
	.nullish();

export const bangumiPreviewSchema = z.object({
	seasons: z
		.array(
			z.object({
				seasonId: z.string().min(1),
				// 一个季最多由三个条目拼成（split cour），与提示词的上限一致
				subjectIds: z.array(z.number().int().positive()).max(3),
			}),
		)
		.min(1),
	hint: hintField,
});

export const bangumiApplySchema = z.object({
	series: z
		.object({
			title: z.string().trim().min(1).max(200).optional(),
			description: z.string().trim().max(5000).optional(),
			date: z
				.union([
					z.object({
						year: z.number().int().min(1900).max(9999),
						month: z.number().int().min(1).max(12),
					}),
					z.null(),
				])
				.optional(),
			status: z.number().int().refine(isWritableSeriesStatus, '系列状态无效').optional(),
			types: z.array(z.number().int().min(minSeriesType).max(maxSeriesType)).optional(),
		})
		.optional(),
	seasons: z
		.array(
			z.object({
				seasonId: z.string().min(1),
				title: z.string().trim().min(1).max(200).optional(),
				// 空串表示清空季简介；缺省表示不修改
				description: z.string().trim().max(5000).optional(),
				date: z
					.union([
						z.object({
							year: z.number().int().min(1900).max(9999),
							month: z.number().int().min(1).max(12),
						}),
						z.null(),
					])
					.optional(),
				// 与季资料端点一致：0 = 清除状态，其余只接受可写状态
				status: z
					.number()
					.int()
					.refine((id) => id === 0 || isWritableSeriesStatus(id), '季状态无效')
					.optional(),
				types: z.array(z.number().int().min(minSeriesType).max(maxSeriesType)).optional(),
				// 有序，首个为主条目；空数组 = 解绑。上限与 preview 的每季条目数一致
				subjectIds: z.array(z.number().int().positive()).max(3).optional(),
				// 归属：缺省表示不修改；`asEntry=true` 时服务端忽略并清空 hostSeasonId
				asEntry: z.boolean().optional(),
				hostSeasonId: z.string().trim().optional(),
				// 排序数组必须是该季全部集的 id 排列，长度与归属在编排层校验
				order: z.array(z.string().min(1)).optional(),
				episodes: z
					.array(
						z.object({
							episodeId: z.string().min(1),
							title: z.string().trim().min(1).max(300),
							// 缺省表示不改集类型；只有正片与特别篇两种
							kind: z.enum(['main', 'special']).optional(),
						}),
					)
					.optional(),
			}),
		)
		.optional(),
});
