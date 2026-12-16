import { z } from 'zod';
import { HINT_MAX_LENGTH } from '~shared/bangumi-hint';
import {
	BANGUMI_CUSTOM_KEYWORDS_MAX,
	BANGUMI_KEYWORD_MAX_LENGTH,
	BANGUMI_MEMBER_KEYWORDS_MAX,
	BANGUMI_SEARCH_OFFSET_MAX,
	BANGUMI_SEARCH_PAGES_MAX,
	BANGUMI_SEARCH_PAGES_MIN,
} from '~shared/bangumi-search';
import { isWritableSeriesStatus } from '~shared/series-status';
import { seriesTypes } from '~shared/series-types';
import { episodeKindValue } from '~server/src/schema/episode-fields';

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

/**
 * 前端回传的搜索页缓存。
 *
 * 同步面板把上次匹配响应里的搜索页原样带回，服务端命中同关键词同 offset 就跳过
 * Bangumi 请求、只重走模型分析。`passthrough()` 保留行里的原始字段：面板要展示
 * 这些行，且字段不齐会让用户核对时看不出请求真实返回了什么。
 */
const searchCacheField = z
	.array(
		z.object({
			keyword: z.string().trim().min(1).max(HINT_MAX_LENGTH),
			offset: z.number().int().min(0).max(BANGUMI_SEARCH_OFFSET_MAX),
			total: z.number().int().min(0),
			data: z
				.array(
					z
						.object({
							id: z.number().int().positive(),
							name: z.string(),
							name_cn: z.string().optional(),
							date: z.string().optional(),
							eps: z.number().optional(),
							platform: z.string().optional(),
						})
						.passthrough(),
				)
				.max(100),
		}),
	)
	.max(200)
	.optional();

/**
 * 前端回传的条目详情与全部原始剧集缓存。
 *
 * 只做最小字段校验（`id`、`name`、剧集 `id/type/sort`），其余详情字段原样保留；
 * 归属是否匹配、是否动画、剧集是否完整由编排层 `normalizeSubjectCache()` 再校验，
 * 不合格的条目会重新请求而不是整次 400。
 */
const subjectCacheField = z
	.array(
		z.object({
			subjectId: z.number().int().positive(),
			detail: z
				.object({
					id: z.number().int().positive(),
					name: z.string(),
					name_cn: z.string().optional(),
					type: z.number().optional(),
				})
				.passthrough(),
			episodes: z.array(
				z
					.object({
						id: z.number(),
						type: z.number(),
						sort: z.number(),
					})
					.passthrough(),
			),
		}),
	)
	.max(300)
	.optional();

/**
 * 一个季的同步写入参数。
 *
 * 季级与系列级共用这一份形状：系列级的 `seasons[]` 每一项、季级 `apply` 的整个请求体
 * 都是它。共用是为了避免两处字段范围分叉——只加一个字段却漏改另一处，会出现
 * 「确认页能提交、季详情页提交 400」。
 */
const seasonApplyShape = {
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
	// 季图集：提供即覆盖，空数组表示解绑；引用存在性与所属系列在编排层校验。
	// 上限只是挡住异常大的数组：每一项都要 stat 一次磁盘，没有上限就成了磁盘探测入口
	images: z.array(z.string().trim().min(1)).max(30).optional(),
	// 排序数组必须是该季全部集的 id 排列，长度与归属在编排层校验
	order: z.array(z.string().min(1)).optional(),
	episodes: z
		.array(
			z.object({
				episodeId: z.string().min(1),
				title: z.string().trim().min(1).max(300),
				// 缺省表示不改集类型；正片/特别篇/OVA/OAD 与自定义文案都接受
				kind: episodeKindValue.optional(),
				/**
				 * Bangumi 的 sort，可为 0 或小数；缺省表示不改集数数字。
				 * `null` 表示清空：对不上官方剧集的额外视频不该顶着「第 6 集」。
				 */
				episodeNumber: z.number().finite().min(0).nullable().optional(),
				/**
				 * 合并集的结束集号：与 `episodeNumber` 组成「第 1-3 集」。
				 * 缺省表示单集（会清掉旧区间）；不大于起始集号时按单集处理。
				 */
				episodeNumberEnd: z.number().finite().min(0).optional(),
			}),
		)
		.optional(),
};

/** `match` 允许不带体：前端首次检索只需要默认页数，`null` 与 `{}` 都算合法 */
export const bangumiMatchSchema = z
	.object({
		hint: hintField,
		// 额外纳入搜索的合并成员标题：按成员逐个勾选，服务端会与真实成员标题求交集。
		// 条数上限只是挡住异常大的数组——真实成员数远小于它，设得太紧会让「合并了很多季」
		// 的正常系列在勾选后直接 400
		memberKeywords: z
			.array(z.string().trim().min(1).max(HINT_MAX_LENGTH))
			.max(BANGUMI_MEMBER_KEYWORDS_MAX)
			.optional(),
		// 用户自己输入的关键词：每个都会独立检索一轮，条数与长度都有上限
		customKeywords: z
			.array(z.string().trim().min(1).max(BANGUMI_KEYWORD_MAX_LENGTH))
			.max(BANGUMI_CUSTOM_KEYWORDS_MAX)
			.optional(),
		searchPages: searchPagesField,
		searchCache: searchCacheField,
	})
	.nullish();

/**
 * 季级 `match`：不需要成员关键词。
 *
 * 季级同步的范围就是这一个季，合并成员的标题参与搜索没有意义（会把别的作品的候选项
 * 拉进这一个季的池子）。页数与补充说明与系列级一致。
 */
export const seasonBangumiMatchSchema = z
	.object({
		hint: hintField,
		customKeywords: z
			.array(z.string().trim().min(1).max(BANGUMI_KEYWORD_MAX_LENGTH))
			.max(BANGUMI_CUSTOM_KEYWORDS_MAX)
			.optional(),
		searchPages: searchPagesField,
		searchCache: searchCacheField,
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
	subjectCache: subjectCacheField,
});

/** 季级 `preview`：季 id 在路径上，体里只有这一季的条目列表与补充说明 */
export const seasonBangumiPreviewSchema = z.object({
	// 一个季最多由三个条目拼成（split cour），与提示词的上限一致
	subjectIds: z.array(z.number().int().positive()).max(3),
	hint: hintField,
	subjectCache: subjectCacheField,
});

export const bangumiApplySchema = z.object({
	/**
	 * 系列主节点：标题 + 图集。
	 *
	 * **标题是系列自己的字段**（与季标题互相独立），由用户在确认页填写/修改，
	 * 不参与主季投影；简介/日期/状态/类型仍然只写季，因为它们是主季的投影。
	 * 这里保留 `series` 这一层，因为标题与主节点图集都属于系列自身，不属于任何季。
	 */
	series: z
		.object({
			/**
			 * 系列标题：提供即覆盖，缺省表示不修改。
			 *
			 * 空串不在这里处理——前端留空时不提交该字段；真要清空标题回默认值，
			 * 走详情页标题框（服务端会还原为系列目录名）。
			 */
			title: z.string().trim().min(1).max(200).optional(),
			// 主节点图集：提供即覆盖，空数组表示清空；引用是否真实存在由编排层校验。
			// 漏在这里声明不会报错——`Validate` 用 `result.data` 覆盖请求体，未声明的字段会被静默丢弃，
			// 表现是「确认页选了封面、写入结果里没有 images」
			images: z.array(z.string().trim().min(1)).max(30).optional(),
			/**
			 * 用户选定的主季：系列资料（简介/日期/类型/状态）从这一季投影。
			 *
			 * 缺省表示不修改。界面只列本次同步涉及的季，只有一个时默认选中；
			 * 归属校验在编排层（必须属于本系列或合并成员）。
			 */
			mainSeasonId: z.string().trim().min(1).optional(),
		})
		.optional(),
	/**
	 * 成员系列自己的字段：标题、主节点图集与主季。
	 *
	 * 合并组里每个系列都有自己的页头资料与 `.img`；只写主系列时，成员在取消合并后
	 * 连自己的标题/封面都没有。主系列走上面的 `series`，这里出现主系列 id 视为参数错误——
	 * 两处都能写会让「哪一个生效」取决于执行顺序。
	 */
	memberSeries: z
		.array(
			z.object({
				seriesId: z.string().trim().min(1),
				/** 该系列自己的标题；缺省表示不修改 */
				title: z.string().trim().min(1).max(200).optional(),
				/**
				 * 该系列主节点图集：提供即覆盖，空数组表示清空。
				 *
				 * 与 `series.images` 同一套规则：引用是否落在**这个系列**的 `.img` 里
				 * 由编排层校验，schema 只挡形状。
				 */
				images: z.array(z.string().trim().min(1)).max(30).optional(),
				mainSeasonId: z.string().trim().min(1).optional(),
			}),
		)
		.max(50)
		.optional(),
	seasons: z.array(z.object(seasonApplyShape)).optional(),
});

/**
 * 季级 `apply`：整份请求体就是一个季，没有 `seasons[]` 包装。
 *
 * 与系列级的差别只有形状：季级写入的归属校验（这一季确实存在、并入目标同系列且已独立）
 * 完全复用 `applyChangeSet()`，不另起一套。
 */
export const seasonBangumiApplySchema = z.object(seasonApplyShape);
