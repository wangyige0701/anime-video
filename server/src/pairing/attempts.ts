/**
 * 配对尝试的频率限制。
 *
 * 6 位配对码只有 100 万种可能，不限速的话挨个试也能进得来。以来源地址为键，窗口内
 * 失败次数达到上限就拒绝，成功后立即清零。
 *
 * 只在内存里记：进程重启后重置，这是可接受的——重启本身就会换掉配对码。
 */

/** 统计窗口 */
const WINDOW_MS = 10 * 60 * 1000;
/** 窗口内允许的失败次数 */
const MAX_FAILURES = 10;
/** 记录上限：超出后清理过期项，避免同网段大量来源把内存撑大 */
const MAX_ENTRIES = 512;

const failures = new Map<string, { count: number; resetAt: number }>();

export function isAttemptBlocked(key: string) {
	const record = failures.get(key);
	if (!record) {
		return false;
	}
	if (record.resetAt <= Date.now()) {
		failures.delete(key);
		return false;
	}
	return record.count >= MAX_FAILURES;
}

export function recordAttemptFailure(key: string) {
	const now = Date.now();
	const record = failures.get(key);
	if (!record || record.resetAt <= now) {
		failures.set(key, { count: 1, resetAt: now + WINDOW_MS });
	} else {
		record.count += 1;
	}
	if (failures.size > MAX_ENTRIES) {
		for (const [entryKey, entry] of failures) {
			if (entry.resetAt <= now) {
				failures.delete(entryKey);
			}
		}
	}
}

export function recordAttemptSuccess(key: string) {
	failures.delete(key);
}

/** 仅供测试：清空全部计数 */
export function resetAttemptBuckets() {
	failures.clear();
}
