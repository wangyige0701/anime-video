import { z } from 'zod';
import { isWritableSeriesStatus } from '~shared/series-status';
import { seriesTypes } from '~shared/series-types';

const minSeriesType = seriesTypes[0].id;
const maxSeriesType = seriesTypes[seriesTypes.length - 1].id;

/**
 * 季资料覆盖参数。
 *
 * 全部字段可选，只写传入项：同步确认页一次提交多个字段，单字段编辑也走同一端点。
 * 图集不在这里（`PUT /season/:id/images` 单独入口），避免两条写路径。
 */
export const seasonProfileSchema = z
	.object({
		// 空串是合法输入：表示恢复默认标题（季目录名），由数据层归一化。
		title: z.string().trim().optional(),
		description: z.string().trim().optional(),
		// `null` 表示清除上线时间，对象表示写入该年月。
		date: z
			.union([
				z.object({
					year: z.number().int().min(1900, '年份不能早于 1900').max(9999, '年份不能晚于 9999'),
					month: z.number().int().min(1, '月份范围是 1-12').max(12, '月份范围是 1-12'),
				}),
				z.null(),
			])
			.optional(),
		types: z.array(z.number().int().min(minSeriesType).max(maxSeriesType)).optional(),
		// 0 = 清除状态（回到「未设置」，列表与条目会回落系列主节点）；其余只接受可写状态。
		// 系列侧清空走 `DELETE /series/:id/status`，季资料是聚合补丁，用同一个字段表达。
		status: z
			.number()
			.int()
			.refine((id) => id === 0 || isWritableSeriesStatus(id), '季状态无效')
			.optional(),
		// 有序，首个为主条目；空数组表示解绑。脏值由数据层再归一化一次。
		subjectIds: z.array(z.number().int().positive('条目 id 必须是正整数')).optional(),
	})
	.refine((value) => Object.keys(value).length > 0, '至少提交一个字段');

/**
 * 条目归属参数。
 *
 * `asEntry` 与 `hostSeasonId` 互斥由数据层保证：独立的季不再「属于」谁，
 * `asEntry=true` 时忽略并清空挂靠；`asEntry=false` 时目标必须是同系列独立季。
 */
export const seasonEntrySchema = z.object({
	asEntry: z.boolean(),
	hostSeasonId: z.string().trim().optional(),
});
