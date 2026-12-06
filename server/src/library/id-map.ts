import fs from 'node:fs/promises';
import type { LibraryIdMap } from '~types/videos';
import { idMapFileOf } from './paths';

/**
 * 合并全部库的 `.data/idmap.json`。
 *
 * 迁移可能分多个根批次执行，前端的映射视图必须是"全部已迁移库的并集"，否则只应用了
 * 一半映射，另一半历史会停在旧 id 上。返回 `generatedAt` 取最新的一个，前端据此判断
 * 是否需要重新应用。
 *
 * 只读、只返回哈希：不含路径与文件名。映射文件不存在时返回 null（尚未迁移）。
 */
export async function readIdMap(roots: readonly string[]): Promise<LibraryIdMap | null> {
	const merged: LibraryIdMap = { generatedAt: '', series: {}, seasons: {}, episodes: {} };
	for (const root of roots) {
		const content = await fs.readFile(idMapFileOf(root), 'utf-8').catch(() => null);
		if (!content) {
			continue;
		}
		let parsed: Partial<LibraryIdMap>;
		try {
			parsed = JSON.parse(content) as Partial<LibraryIdMap>;
		} catch {
			// 半写/损坏的映射不能拖垮整个接口：跳过该库，其余库仍然可用
			continue;
		}
		if (!parsed || typeof parsed !== 'object') {
			continue;
		}
		if (typeof parsed.generatedAt === 'string' && parsed.generatedAt > merged.generatedAt) {
			merged.generatedAt = parsed.generatedAt;
		}
		Object.assign(merged.series, parsed.series ?? {});
		Object.assign(merged.seasons, parsed.seasons ?? {});
		Object.assign(merged.episodes, parsed.episodes ?? {});
	}
	return merged.generatedAt ? merged : null;
}
