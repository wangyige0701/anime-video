/**
 * 详情页「季内行」的合并与排序。
 *
 * 季里有两类行：真实的集（来自文件扫描）与空集占位（来自 Bangumi 剧集）。
 * 两者必须按**集号**混排，否则「第 1、2、5 集有了文件，第 3、4 集是空的」会显示成
 * 1、2、5、3、4 这种看不出缺口的顺序。
 *
 * 没有占位时**原样返回**：不能让这次改动改变已有季的显示顺序（真实集的顺序是用户拖出来的，
 * 与文件名里的集号未必一致）。
 */
import { isUndefined } from '@wang-yige/utils';
import type { SeasonSlot } from '~types/videos';
import { parseEpisodeNumber } from '~shared/episode-number';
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

/** 从绝对路径里取文件名——集号只存在于文件名，目录部分不能参与判断 */
export function fileNameOf(filePath: string) {
	const parts = filePath.split(/[\\/]/);
	return parts[parts.length - 1] ?? '';
}

/** 占位行的标题：官方没给标题时给一个可读的占位文案 */
export function slotTitleOf(slot: SeasonSlot) {
	return slot.title || `第 ${slot.number} 集`;
}

/**
 * 合并真实集与占位。
 *
 * - 有占位：按集号升序混排；解析不出集号的集（特别篇、合集）保持原有相对顺序排在末尾。
 * - 无占位：完全按传入顺序返回，等价于本次改动之前的行为。
 */
export function buildSeasonRows(episodes: readonly Episode[], slots: readonly SeasonSlot[]): SeasonRow[] {
	if (!slots.length) {
		return episodes.map((episode) => ({ kind: 'episode', episode }));
	}

	const numbered: Array<{ row: SeasonRow; number: number; order: number }> = [];
	const rest: SeasonRow[] = [];
	episodes.forEach((episode, index) => {
		const number = episode.episodeNumber ?? parseEpisodeNumber(fileNameOf(episode.path));
		if (isUndefined(number)) {
			rest.push({ kind: 'episode', episode });
			return;
		}
		numbered.push({ row: { kind: 'episode', episode }, number, order: index });
	});
	slots.forEach((slot, index) => {
		// 同一集号既有文件又有占位时，集在前：文件是事实，占位只是预期
		numbered.push({ row: { kind: 'slot', slot }, number: slot.number, order: episodes.length + index });
	});

	numbered.sort((a, b) => a.number - b.number || a.order - b.order);
	return [...numbered.map((item) => item.row), ...rest];
}
