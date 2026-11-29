/**
 * 以固定并发上限执行异步任务。
 *
 * 用于「任务多、单个任务都是 IO 等待」的场景（磁盘扫描、上游接口批量拉取）：
 * 全串行会把总耗时累加成任务数 × 单次延迟，全并发又可能一次打开过多文件句柄
 * 或把上游打到限流。
 *
 * 结果顺序与入参顺序一致，便于调用方继续按原顺序输出。
 *
 * 任一任务抛错即整体失败，并**停止领取新任务**：已经发出的请求无法撤销，但不必
 * 继续消耗配额——例如并发拉取多个 Bangumi 条目时，其中一个 404 后其余不必再跑。
 */
export async function mapWithConcurrency<T, R>(
	items: readonly T[],
	limit: number,
	worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
	const size = Math.floor(limit);
	if (!Number.isFinite(size) || size < 1) {
		throw new Error('并发上限必须是大于 0 的整数');
	}
	if (items.length === 0) {
		return [];
	}

	const results = new Array<R>(items.length);
	let cursor = 0;
	/** 失败标记：置位后所有协程在下一轮循环前退出，不再领新下标 */
	let failed = false;

	/** 单个工作协程：不断领取下一个下标直到取完或出现失败 */
	async function run() {
		while (!failed && cursor < items.length) {
			const index = cursor++;
			try {
				results[index] = await worker(items[index]!, index);
			} catch (error) {
				failed = true;
				throw error;
			}
		}
	}

	// 并发数不超过任务数，避免创建空转协程
	const workers = Array.from({ length: Math.min(size, items.length) }, () => run());
	await Promise.all(workers);
	return results;
}
