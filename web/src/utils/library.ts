/**
 * 收藏与浏览历史的纯逻辑。
 *
 * 这两份数据只存在本机（`storage/schema.ts` 的 collect_state / history_state），
 * 不经过服务端，因此排序、去重、上限裁剪都在这里用纯函数表达，
 * store 只负责把结果接回响应式状态并落盘。
 */

/** 浏览历史最多保留的条数：再久远的记录没有回看价值，只会白占存储 */
export const HISTORY_LIMIT = 100;

/** 收藏表的一行（`position` 是用户手动调整后的顺序） */
export interface CollectRowLike {
	seriesId: string;
	position: number;
}

/** 历史表的一行 */
export interface HistoryRowLike {
	seriesId: string;
	viewedAt: number;
}

/** 内存中的一条浏览记录 */
export interface HistoryEntry {
	seriesId: string;
	viewedAt: number;
}

/**
 * 收藏行 → 有序的系列 id。
 *
 * 存储层没有可靠的遍历顺序（IndexedDB 按主键、localStorage 按写入先后），
 * 顺序只能由 `position` 决定；缺失或非有限值一律当作末尾，并保留读取顺序作为
 * 次级比较——两个位置都非法时 `Infinity - Infinity` 是 `NaN`，比较结果不确定，
 * 显式给一个稳定的兜底才能保证每次渲染的顺序一致。
 */
export function sortCollectIds(rows: readonly CollectRowLike[]): string[] {
	return rows
		.map((row, index) => ({
			id: row.seriesId,
			position: Number.isFinite(row.position) ? row.position : Number.POSITIVE_INFINITY,
			index,
		}))
		.filter((item) => !!item.id)
		.sort((left, right) => left.position - right.position || left.index - right.index)
		.map((item) => item.id);
}

/** 读取到的历史行 → 最近浏览在前；同一系列出现多行时只保留最新一条 */
export function toHistoryEntries(rows: readonly HistoryRowLike[]): HistoryEntry[] {
	const latest = new Map<string, number>();
	for (const row of rows) {
		if (!row.seriesId || !Number.isFinite(row.viewedAt)) {
			continue;
		}
		latest.set(row.seriesId, Math.max(latest.get(row.seriesId) ?? 0, row.viewedAt));
	}
	return [...latest.entries()]
		.map(([seriesId, viewedAt]) => ({ seriesId, viewedAt }))
		.sort((left, right) => right.viewedAt - left.viewedAt);
}

/**
 * 记一次浏览。
 *
 * 同一部动画再次浏览是「挪到最前面」而不是追加一条新记录：历史列表里出现
 * 重复条目既占位置，也会让「上次看到哪部」这个判断变得不确定。
 * 超过上限时从末尾截断，被截掉的条目由调用方负责删除对应存储行。
 */
export function upsertHistoryEntry(
	entries: readonly HistoryEntry[],
	seriesId: string,
	viewedAt: number,
	limit = HISTORY_LIMIT,
): HistoryEntry[] {
	const next = [{ seriesId, viewedAt }, ...entries.filter((entry) => entry.seriesId !== seriesId)];
	return next.slice(0, Math.max(1, limit));
}

/**
 * 按 id 顺序取出系列对象。
 *
 * 系列可能已经被删除或重新扫描过，找不到的 id 直接跳过——收藏与历史都是
 * 本机旧数据，不能因为一条失效记录让整页空白。
 */
export function pickSeries<T extends { id: string }>(ids: readonly string[], lookup: Map<string, T>): T[] {
	const result: T[] = [];
	const seen = new Set<string>();
	for (const id of ids) {
		if (seen.has(id)) {
			continue;
		}
		const series = lookup.get(id);
		if (series) {
			seen.add(id);
			result.push(series);
		}
	}
	return result;
}
