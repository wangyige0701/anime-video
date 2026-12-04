/**
 * 补充说明重算的滑动窗口限额。
 *
 * 不带说明的请求完全不受这里影响：一张白纸重新匹配与「换个说法再试一次」不是同一件事，
 * 后者每点一次就是一次模型调用（对齐阶段还是每一季一次），必须能被拦住。
 *
 * 计数放在进程内存里：它约束的是「这台机器上的这个系列被反复重算」，
 * 进程重启后清零无妨——真正花钱的动作已经发生在重启之前，重启并不能把账单退回来。
 */
import { HINT_MAX_ATTEMPTS, HINT_WINDOW_MS } from '~shared/bangumi-hint';
import { Status } from '~shared/http-status';
import { ApiError } from '~server/src/error';

export interface HintLimiter {
	/** 记一次带说明的重算；超出窗口上限时抛错，请求不会发到模型 */
	consume(seriesId: string, now?: number): void;
}

export function createHintLimiter(max = HINT_MAX_ATTEMPTS, windowMs = HINT_WINDOW_MS): HintLimiter {
	const records = new Map<string, number[]>();
	return {
		consume(seriesId, now = Date.now()) {
			const recent = (records.get(seriesId) ?? []).filter((time) => now - time < windowMs);
			if (recent.length >= max) {
				const wait = Math.max(1, Math.ceil((windowMs - (now - recent[0]!)) / 1000));
				// 同一段文案同时给响应体和 Error.message：前者给用户看，后者让 4xx 日志能看出原因
				const message = `补充说明重新计算每 ${Math.round(windowMs / 60000)} 分钟最多 ${max} 次，请 ${wait} 秒后再试`;
				throw new ApiError(Status.Failed, message, message);
			}
			recent.push(now);
			records.set(seriesId, recent);
		},
	};
}

export const hintLimiter = createHintLimiter();
