import fs from 'node:fs/promises';
import path from 'node:path';
import type { LibraryIdMap } from '~types/videos';
import { idMapFileOf } from './paths';

/**
 * 库迁移产出的 id 映射（`<库根>/.data/idmap.json`）。
 *
 * 两个写入方共用这一份文件：
 * - 一次性迁移脚本 / 换前缀（`scripts/migrate-library.ts`、`cli/library.ts`）：整份重写；
 * - 换源（`POST /data/upload/sessions/:id/complete`）：**追加** old→new，`generatedAt` 更新。
 *
 * 读取侧（`readIdMap()`）合并全部库的映射交给前端重映射，所以这里只负责一个根的文件。
 */

/** 逐字段合并：迁移文件与本文件的结构一致，缺失字段按空表处理 */
function normalize(parsed: unknown): LibraryIdMap | null {
	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
		return null;
	}
	const value = parsed as Partial<LibraryIdMap>;
	return {
		generatedAt: typeof value.generatedAt === 'string' ? value.generatedAt : '',
		series: isPlainRecord(value.series) ? value.series : {},
		seasons: isPlainRecord(value.seasons) ? value.seasons : {},
		episodes: isPlainRecord(value.episodes) ? value.episodes : {},
	};
}

function isPlainRecord(value: unknown): value is Record<string, string> {
	return !!value && typeof value === 'object' && !Array.isArray(value);
}

/**
 * 新增映射的时间戳。
 *
 * 前端用 `idMapAppliedAt >= generatedAt` 判断「这份映射已经应用过」，因此**必须严格递增**：
 * 同一毫秒内连续换两集时，秒级/毫秒级相同的两个时间戳会让第二次的映射被当成已应用而跳过。
 */
function nextGeneratedAt(previous: string): string {
	const now = new Date();
	const next = now.toISOString();
	if (!previous) {
		return next;
	}
	if (next > previous) {
		return next;
	}
	const base = Date.parse(previous);
	return new Date(Number.isFinite(base) ? base + 1 : now.getTime() + 1).toISOString();
}

/**
 * 向一个库的 `idmap.json` 追加映射，返回合并后的完整内容。
 *
 * - 文件不存在（尚未迁移）或内容损坏时按「只有本次映射」处理，不因为历史文件坏掉就拒绝换源；
 * - 写临时文件再 rename：半写的映射会让前端读到一个不完整的字典，且无从判断缺了什么；
 * - 只写当前根的映射，跨库引用由前端合并各根的文件补齐。
 */
export async function appendIdMap(
	root: string,
	patch: Pick<LibraryIdMap, 'episodes'> & Partial<Pick<LibraryIdMap, 'series' | 'seasons'>>,
): Promise<LibraryIdMap> {
	const file = idMapFileOf(root);
	const current = await fs
		.readFile(file, 'utf-8')
		.then((content) => {
			try {
				return normalize(JSON.parse(content) as unknown);
			} catch {
				return null;
			}
		})
		.catch(() => null);

	const merged: LibraryIdMap = {
		generatedAt: nextGeneratedAt(current?.generatedAt ?? ''),
		series: { ...current?.series, ...patch.series },
		seasons: { ...current?.seasons, ...patch.seasons },
		episodes: { ...current?.episodes, ...patch.episodes },
	};

	await fs.mkdir(path.dirname(file), { recursive: true });
	const temp = `${file}.${process.pid}.tmp`;
	await fs.writeFile(temp, JSON.stringify(merged), 'utf-8');
	await fs.rename(temp, file);
	return merged;
}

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
		let parsed: unknown;
		try {
			parsed = JSON.parse(content) as unknown;
		} catch {
			// 半写/损坏的映射不能拖垮整个接口：跳过该库，其余库仍然可用
			continue;
		}
		const normalized = normalize(parsed);
		if (!normalized) {
			continue;
		}
		if (normalized.generatedAt > merged.generatedAt) {
			merged.generatedAt = normalized.generatedAt;
		}
		Object.assign(merged.series, normalized.series);
		Object.assign(merged.seasons, normalized.seasons);
		Object.assign(merged.episodes, normalized.episodes);
	}
	return merged.generatedAt ? merged : null;
}
