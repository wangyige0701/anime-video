import type { BangumiCurrentSnapshot } from '@/utils/bangumiSync';
import {
	applyBangumi,
	applySeasonBangumi,
	downloadSeriesImages,
	matchBangumi,
	matchSeasonBangumi,
	previewBangumi,
	previewSeasonBangumi,
} from '@/api/bangumi';
import { toSeriesPreviewResult, flattenSeasonApply } from '@/utils/seasonBangumiSync';
import type { BangumiSyncScope } from './useBangumiSync';

/**
 * 两种同步范围的接线。
 *
 * 流程完全共用（见 `useBangumiSync`），差别只在这里：
 * - 系列级调 `/data/series/:id/bangumi/*`，范围是「主系列 + 被合并成员」；
 * - 季级调 `/data/season/:id/bangumi/*`，预览结果只有一季，提交前再把
 *   `seasons[0]` 拆成平铺的一项（服务端的季级 apply 就是这个形状）。
 *
 * 放在单独模块而不是写在两个入口组件里：入口只负责「取快照 → 打开对话框 → 处理结果」，
 * 不需要知道接口形状。
 */
export function createSeriesScope(seriesId: string, snapshot: BangumiCurrentSnapshot): BangumiSyncScope {
	return {
		kind: 'series',
		key: seriesId,
		seriesId,
		snapshot,
		match: (options) => matchBangumi(seriesId, options),
		preview: (mapping, hint) => previewBangumi(seriesId, mapping, hint),
		apply: (input) => applyBangumi(seriesId, input),
		// 封面都落在系列目录的 `.img`，系列级与季级用的是同一个入口
		downloadImages: (subjectIds, sizes) => downloadSeriesImages(seriesId, subjectIds, sizes),
	};
}

/**
 * 季级范围。
 *
 * 没有成员关键词（合并是系列级概念），`match` 的 `memberKeywords` 直接丢弃；
 * `preview` 只把这一季的条目数组发过去——服务端按同一套对齐逻辑生成 diff。
 */
export function createSeasonScope(
	seasonId: string,
	seriesId: string,
	snapshot: BangumiCurrentSnapshot,
): BangumiSyncScope {
	return {
		kind: 'season',
		key: seasonId,
		seriesId,
		snapshot,
		match: (options) => matchSeasonBangumi(seasonId, { hint: options.hint, searchPages: options.searchPages }),
		preview: async (mapping, hint) => {
			const subjectIds = mapping.find((item) => item.seasonId === seasonId)?.subjectIds ?? [];
			const result = await previewSeasonBangumi(seasonId, subjectIds, hint);
			return toSeriesPreviewResult(result);
		},
		downloadImages: (subjectIds, sizes) => downloadSeriesImages(seriesId, subjectIds, sizes),
		apply: async (input) => {
			const item = flattenSeasonApply(input);
			// 没有任何实际改动时不发请求：季级 apply 的请求体就是这一项，空项等于白写一次
			if (!item) {
				return;
			}
			await applySeasonBangumi(seasonId, item);
		},
	};
}
