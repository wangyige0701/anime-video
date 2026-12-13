/**
 * 把本次写入集数数字的集插进现有顺序。
 *
 * 其它集保持当前相对顺序；旧集缺数字时用修改前的 sort 参与定位。
 * 多个新数字按数值依次插入，相同数字保持原顺序。
 */
export function insertEpisodeNumbers(
	entries: Array<{ id: string; sort: number; episodeNumber?: number }>,
	updates: ReadonlyMap<string, number>,
): string[] {
	const current = entries
		.map((entry, index) => ({ ...entry, index }))
		.sort((a, b) => a.sort - b.sort || a.index - b.index);
	const moving = current
		.filter((entry) => updates.has(entry.id) && updates.get(entry.id) !== entry.episodeNumber)
		.sort((a, b) => updates.get(a.id)! - updates.get(b.id)! || a.index - b.index);
	const movingIds = new Set(moving.map((entry) => entry.id));
	const ordered = current.filter((entry) => !movingIds.has(entry.id));
	for (const entry of moving) {
		const number = updates.get(entry.id)!;
		const next = ordered.findIndex(
			(other) => (updates.get(other.id) ?? other.episodeNumber ?? other.sort) > number,
		);
		ordered.splice(next < 0 ? ordered.length : next, 0, entry);
	}
	return ordered.map((entry) => entry.id);
}
