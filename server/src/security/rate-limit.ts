/**
 * 写操作的进程内滑动窗口限流。
 *
 * 与 `bangumi/hint-limit.ts` 同一套思路（数组 + 时间过滤 + 提前算出等待秒数），
 * 差别只有两点：按「动作」分别计数，并允许额外的 `key`（例如按系列 id 分桶）。
 *
 * 为什么按动作计数而不是全局限一个数：「建两个系列」和「下三十张封面」的合理频率
 * 完全不同，共用一个计数器会让正常操作互相挤占额度。
 *
 * 为什么不落盘：计数约束的是「这台机器上的重复点击」，进程重启后清零无妨——
 * 已经发生的副作用不会因为重启而回滚，重启本身也不是绕过限流的手段（脚本重启服务
 * 的成本远高于等十分钟）。
 */
import type { RateAction } from '~shared/security-limits';
import { RATE_ACTION_LABELS, RATE_LIMITS, RATE_WINDOW_MS } from '~shared/security-limits';
import { Status } from '~shared/http-status';
import { ApiError } from '~server/src/error';

export interface RateLimiter {
	/**
	 * 记一次动作。
	 *
	 * @param action 动作名，上限来自 `RATE_LIMITS`
	 * @param key    可选分桶键（系列 id / 季 id）；不传表示整个动作共用一个桶
	 * @throws ApiError 429，文案里带需要等待的秒数
	 */
	consume(action: RateAction, key?: string, now?: number): void;
	/** 当前窗口内已用次数（测试与调试用，不要拿来对外暴露接口） */
	count(action: RateAction, key?: string, now?: number): number;
}

/** 记录表的键：动作 + 分桶键 */
function bucketKey(action: RateAction, key?: string) {
	return key ? `${action}:${key}` : action;
}

export interface RateLimiterOptions {
	limits?: Partial<Record<RateAction, number>>;
	windowMs?: number;
	/** 分桶数量上限，超过时清掉过期最彻底的桶，避免长时间运行后无界增长 */
	maxBuckets?: number;
}

export function createRateLimiter(options: RateLimiterOptions = {}): RateLimiter {
	const windowMs = options.windowMs ?? RATE_WINDOW_MS;
	const maxBuckets = options.maxBuckets ?? 500;
	const records = new Map<string, number[]>();

	/** 清掉整张表里所有过期时间戳；只在超过桶数上限时调用 */
	function pruneExpired(now: number) {
		for (const [key, times] of records) {
			const recent = times.filter((time) => now - time < windowMs);
			if (recent.length) {
				records.set(key, recent);
			} else {
				records.delete(key);
			}
		}
	}

	return {
		count(action, key, now = Date.now()) {
			const times = records.get(bucketKey(action, key)) ?? [];
			return times.filter((time) => now - time < windowMs).length;
		},

		consume(action, key, now = Date.now()) {
			const bucket = bucketKey(action, key);
			const recent = (records.get(bucket) ?? []).filter((time) => now - time < windowMs);
			const max = options.limits?.[action] ?? RATE_LIMITS[action];
			if (recent.length >= max) {
				const wait = Math.max(1, Math.ceil((windowMs - (now - recent[0]!)) / 1000));
				const minutes = Math.round(windowMs / 60000);
				const message = `${RATE_ACTION_LABELS[action]}每 ${minutes} 分钟最多 ${max} 次，请 ${wait} 秒后再试`;
				// 文案同时给响应体与 Error.message：前者给用户看，后者让 4xx 日志能看出原因
				throw new ApiError(Status.TooManyRequests, message, message);
			}
			recent.push(now);
			// 重新 set 会把该键移到 Map 末尾：迭代顺序即「最近使用顺序」的后半段，
			// 下面淘汰时从头部取，天然先丢最久没动过的桶
			records.delete(bucket);
			records.set(bucket, recent);
			if (records.size > maxBuckets) {
				pruneExpired(now);
				// 只清过期项挡不住「一直换新键」：仍然超限时按最久未使用淘汰
				while (records.size > maxBuckets) {
					const oldest = records.keys().next();
					if (oldest.done) {
						break;
					}
					records.delete(oldest.value);
				}
			}
		},
	};
}

/** 进程级限流器：所有写接口共用一份，计数才有意义 */
export const rateLimiter = createRateLimiter();
