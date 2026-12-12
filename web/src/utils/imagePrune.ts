import type { ImagePruneScan } from '~types/videos';

/**
 * 清理任务结束后，把已删项从扫描结果里摘掉。
 *
 * 三处数字必须一起改，否则界面的结论会自相矛盾：
 *
 * - `items`：删掉的不该再出现在清单里；被跳过的保留，让用户看到原因；
 * - `total`：这是「磁盘上的图片数」，删除后要减去实际删掉的数量；
 * - `unusedBytes`：只统计**仍可清理**的体积（`protected` 从未计入），
 *   不重算的话摘要会一直显示已经释放掉的空间。
 *
 * 匹配键是「系列 id + 文件名」而不是文件名：不同系列可以有同名的 `.img/cover.jpg`，
 * 只按名字摘行会把另一系列的同名列一起删掉、`total` 也会多减。
 *
 * 只按「扫描结果里确实存在的项」计数：服务端返回的 `deleted` 理论上都来自这份清单，
 * 但过期快照或重复提交时多出来的项不该把 `total` 减成负数。
 */
export function applyPruneResult(
	scan: ImagePruneScan,
	deleted: Array<{ seriesId: string; name: string }>,
): ImagePruneScan {
	/** 按系列分组匹配：不能只按文件名——不同系列可以有同名的 `.img/cover.jpg` */
	const deletedBySeries = new Map<string, Set<string>>();
	for (const entry of deleted) {
		const names = deletedBySeries.get(entry.seriesId) ?? new Set<string>();
		names.add(entry.name);
		deletedBySeries.set(entry.seriesId, names);
	}
	let removedCount = 0;
	const items = scan.items.filter((item) => {
		const names = deletedBySeries.get(item.seriesId);
		if (!names?.has(item.name)) {
			return true;
		}
		removedCount += 1;
		return false;
	});
	return {
		...scan,
		total: Math.max(0, scan.total - removedCount),
		unusedBytes: items.reduce((sum, item) => (item.protected ? sum : sum + item.size), 0),
		items,
	};
}
