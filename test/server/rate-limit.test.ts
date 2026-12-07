import { describe, expect, it } from 'vitest';
import { createRateLimiter } from '~server/src/security/rate-limit';

/**
 * 写操作限流。
 *
 * 纯进程内状态，用注入的 `now` 推进时间，不 sleep。
 */

const WINDOW = 10 * 60 * 1000;

describe('滑动窗口', () => {
	it('未超上限时一次一记', () => {
		const limiter = createRateLimiter({ limits: { imageDownload: 3 }, windowMs: WINDOW });
		const now = 1_000;
		limiter.consume('imageDownload', 's1', now);
		limiter.consume('imageDownload', 's1', now + 10);
		expect(limiter.count('imageDownload', 's1', now + 20)).toBe(2);
	});

	it('超过上限时抛 429，文案带等待秒数', () => {
		const limiter = createRateLimiter({ limits: { imageDownload: 2 }, windowMs: WINDOW });
		const now = 1_000;
		limiter.consume('imageDownload', 's1', now);
		limiter.consume('imageDownload', 's1', now + WINDOW / 2);
		// 第一次与现在相距半窗，还需要等半窗
		expect(() => limiter.consume('imageDownload', 's1', now + WINDOW / 2)).toThrowError(
			expect.objectContaining({ code: 429, body: expect.stringContaining('300 秒后再试') }),
		);
	});

	it('窗口外的记录自动过期', () => {
		const limiter = createRateLimiter({ limits: { imageDownload: 1 }, windowMs: WINDOW });
		limiter.consume('imageDownload', 's1', 0);
		limiter.consume('imageDownload', 's1', WINDOW + 1);
		expect(limiter.count('imageDownload', 's1', WINDOW + 1)).toBe(1);
	});
});

describe('按动作与分桶隔离', () => {
	it('不同动作各自计数', () => {
		const limiter = createRateLimiter({ limits: { imageDownload: 1, createSeries: 1 }, windowMs: WINDOW });
		limiter.consume('imageDownload', 's1', 0);
		// 图片下载用满了不该影响新建系列
		expect(() => limiter.consume('createSeries', undefined, 0)).not.toThrow();
	});

	it('不同系列各自计数', () => {
		const limiter = createRateLimiter({ limits: { imageDownload: 1 }, windowMs: WINDOW });
		limiter.consume('imageDownload', 's1', 0);
		expect(() => limiter.consume('imageDownload', 's2', 0)).not.toThrow();
		expect(() => limiter.consume('imageDownload', 's1', 0)).toThrow();
	});
});

describe('内存占用', () => {
	it('桶数上限是硬上限：满了按最久未使用淘汰', () => {
		const limiter = createRateLimiter({ limits: { imageDownload: 5 }, windowMs: WINDOW, maxBuckets: 3 });
		for (const key of ['a', 'b', 'c', 'd']) {
			limiter.consume('imageDownload', key, 0);
		}
		// 上限 3、记了 4 个键：最久没动的 'a' 被丢掉，最近使用的 'd' 还在
		expect(limiter.count('imageDownload', 'a', 0)).toBe(0);
		expect(limiter.count('imageDownload', 'd', 0)).toBe(1);
		// 时间推进到全部过期后再记一次：过期桶被清掉，不残留
		limiter.consume('imageDownload', 'e', WINDOW + 1);
		expect(limiter.count('imageDownload', 'd', WINDOW + 1)).toBe(0);
	});

	it('窗口内反复使用同一个键不会把它淘汰掉', () => {
		const limiter = createRateLimiter({ limits: { imageDownload: 5 }, windowMs: WINDOW, maxBuckets: 2 });
		limiter.consume('imageDownload', 'keep', 0);
		limiter.consume('imageDownload', 'other', 0);
		// 再用一次 'keep'：它被移到「最近使用」一侧，随后挤进来第三个键时不会先丢它
		limiter.consume('imageDownload', 'keep', 0);
		limiter.consume('imageDownload', 'third', 0);
		expect(limiter.count('imageDownload', 'keep', 0)).toBe(2);
		expect(limiter.count('imageDownload', 'other', 0)).toBe(0);
	});
});
