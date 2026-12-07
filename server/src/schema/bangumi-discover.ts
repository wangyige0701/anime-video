import { z } from 'zod';
import { BANGUMI_SEARCH_OFFSET_MAX, BANGUMI_SEARCH_PAGES_MAX } from '~shared/bangumi-search';

/**
 * 独立检索与条目详情的入参。
 *
 * 与同步的参数模式分开文件：同步的起点是「一个已存在的系列」，这里的起点是用户输入，
 * 字段集合与边界都不同，放一起会让两边的约束互相污染。
 */

/** `YYYY-MM-DD`；只校验形状，具体日历合法性交给上游 */
const dateField = z
	.string()
	.trim()
	.regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD');

export const bangumiDiscoverSearchSchema = z
	.object({
		// 关键词与季度至少给一个：两者都空等于「搜全站」，不是任何正常入口的行为。
		// 允许空串：抽屉里把关键词清空、只留季度是正常操作，不该变成「参数过短」的 400
		keyword: z.string().trim().max(100).optional(),
		airDate: z.object({ from: dateField, to: dateField }).optional(),
		sort: z.enum(['match', 'heat', 'rank', 'score']).optional(),
		searchPages: z.number().int().min(1).max(BANGUMI_SEARCH_PAGES_MAX).optional(),
		// 「加载更多」的起点：必须是已返回条数，不是页号——去重会让页号与条数不再一一对应
		offset: z.number().int().min(0).max(BANGUMI_SEARCH_OFFSET_MAX).optional(),
	})
	.refine((value) => !!value.keyword || !!value.airDate, { message: '关键词与季度至少填一个' })
	// `YYYY-MM-DD` 可以直接按字符串比大小；反序会让上游返回空列表，看起来像「这个季度没有新番」
	.refine((value) => !value.airDate || value.airDate.from < value.airDate.to, {
		message: '季度区间的开始日期必须早于结束日期',
	});

export const bangumiDiscoverSubjectsSchema = z.object({
	subjectIds: z.array(z.number().int().positive()).min(1).max(20),
});
