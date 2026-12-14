/**
 * 详情页「季内行」的合并与排序。
 *
 * 顺序只有一个依据：**位置 `sort`**。真实集按 `sort` 升序，占位没有 `sort`，
 * 用它的集号当位置插进同一序列——同步 Bangumi 时服务端会把 `sort` 按官方顺序整体
 * 重写（`rewriteEpisodeOrder`），那时位置与集号一致，占位号可以直接当位置用。
 *
 * 集号不参与排序：它只是显示值，用户可以随手改成 18.5 而不移动位置；
 * 也不拿文件名里解析出的编号来排——那会和拖拽/写入后的 `sort` 打架，
 * 出现「标签是第 3 集、实际排在第 5 位」这类错位。
 */
import type { SeasonSlot } from '~types/videos';
import type { Episode } from '@/data/episode';

export interface SeasonEpisodeRow {
	kind: 'episode';
	episode: Episode;
}

export interface SeasonSlotRow {
	kind: 'slot';
	slot: SeasonSlot;
}

export type SeasonRow = SeasonEpisodeRow | SeasonSlotRow;

/**
 * 点击这一行能否播放。
 *
 * 占位是「还没有内容」，点击恒不响应；编辑集数或集标题时这一下只用于结束编辑，
 * 也不能启动播放器（否则改个标题就把视频放起来）。判定集中在纯函数里，
 * 组件只负责把两类编辑态合并成一个布尔值传进来。
 */
export function canPlaySeasonRow(kind: SeasonRow['kind'], editing: boolean) {
	return kind === 'episode' && !editing;
}

/** 行 key：集用 id，占位用 `slot-<集号>`，两者不会撞车 */
export function seasonRowKey(row: SeasonRow) {
	return row.kind === 'episode' ? row.episode.id : row.slot.id;
}

/** 从绝对路径里取文件名——上传与换源要用它做默认名与候选匹配 */
export function fileNameOf(filePath: string) {
	const parts = filePath.split(/[\\/]/);
	return parts[parts.length - 1] ?? '';
}

/** 占位行的标题：官方没给标题时给一个可读的占位文案 */
export function slotTitleOf(slot: SeasonSlot) {
	return slot.title || `第 ${slot.number} 集`;
}

interface RankedRow {
	row: SeasonRow;
	/** 该行占据的位置：真实集取 `sort`，占位取集号 */
	rank: number;
	/** 同一位置时文件在前：文件是事实，占位只是预期 */
	file: boolean;
	/** 兜底稳定序，保证同位置、同类型的行保持传入顺序 */
	order: number;
}

/**
 * 合并真实集与占位。
 *
 * 始终按位置排序，不区分有没有占位：`episodes` 本身就按 `sort` 从服务端返回，
 * 显式再排一次是让「顺序只看 sort」这件事只有一处实现。
 */
export function buildSeasonRows(episodes: readonly Episode[], slots: readonly SeasonSlot[]): SeasonRow[] {
	const rows: RankedRow[] = [];
	episodes.forEach((episode, index) => {
		rows.push({ row: { kind: 'episode', episode }, rank: episode.sort, file: true, order: index });
	});
	slots.forEach((slot, index) => {
		rows.push({
			row: { kind: 'slot', slot },
			rank: slot.number,
			file: false,
			order: episodes.length + index,
		});
	});
	rows.sort(
		(left, right) => left.rank - right.rank || Number(right.file) - Number(left.file) || left.order - right.order,
	);
	return rows.map((item) => item.row);
}
