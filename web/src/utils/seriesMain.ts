/**
 * 合并关系反查：成员系列 → 主系列。
 *
 * 合并关系只保存在主系列的 `mergedIds`（有序数组）里，成员自己没有反向引用。
 * 但「用户看到的是哪个系列」有两个地方必须按主系列算：首页卡片（成员不出卡）
 * 与季详情页的播放记录 / 历史 / 返回链接——用成员 id 记录时，系列详情页按主系列
 * 读不到同一集，同一集在两页的进度、最近观看与历史条目会各存一份。
 *
 * 推导口径只有这一处：自引用（`mergedIds` 含自己）与悬空 id 都忽略，后者自然由
 * `mainSeriesIdOf()` 回落到原 id。
 */

/** 只需要合并字段：`Series` 实例与首页的 `SeriesIndexItem` 都能直接传 */
export interface MergeSeriesItem {
	id: string;
	mergedIds?: string[];
}

/** 成员系列 id → 主系列 id */
export function buildMemberToMain(list: readonly MergeSeriesItem[]): Map<string, string> {
	const result = new Map<string, string>();
	for (const series of list) {
		for (const memberId of series.mergedIds ?? []) {
			if (memberId !== series.id) {
				result.set(memberId, series.id);
			}
		}
	}
	return result;
}

/**
 * 某个系列在展示层面的主系列。
 *
 * 不是成员（或成员不在列表里、合并已解除）时返回原 id，调用方不需要再判一次。
 */
export function mainSeriesIdOf(list: readonly MergeSeriesItem[], seriesId: string): string {
	return buildMemberToMain(list).get(seriesId) ?? seriesId;
}
