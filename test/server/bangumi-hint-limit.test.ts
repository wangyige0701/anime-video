import { describe, expect, it } from 'vitest';
import { createHintLimiter } from '~server/src/integrations/bangumi/hint-limit';
import { HINT_MAX_ATTEMPTS } from '~shared/bangumi-hint';

/**
 * 限额存在的意义：补充说明每用一次就是一次模型调用（对齐阶段是每季一次），
 * 没有上限时「不停点重新匹配」就是一条无底洞。这里只测计数与窗口，
 * 「超限时请求不会发到模型」由控制器在执行前调用 `consume()` 保证。
 */
describe('补充说明重算限额', () => {
	it('窗口内只放行固定次数，超限报错并给出等待秒数', () => {
		const limiter = createHintLimiter(2, 60_000);
		limiter.consume('s1', 1_000);
		limiter.consume('s1', 2_000);
		expect(() => limiter.consume('s1', 3_000)).toThrow(/最多 2 次/);
		// 最早那次在 61s 过期，3s 时还要等 58s
		expect(() => limiter.consume('s1', 3_000)).toThrow(/58 秒后再试/);
	});

	it('窗口滑过之后重新可用', () => {
		const limiter = createHintLimiter(2, 60_000);
		limiter.consume('s1', 0);
		limiter.consume('s1', 1_000);
		expect(() => limiter.consume('s1', 2_000)).toThrow();
		// 6 万毫秒时第一次已过期，只剩 1 次占位
		expect(() => limiter.consume('s1', 60_000)).not.toThrow();
	});

	it('不同系列各自计数，不互相占用额度', () => {
		const limiter = createHintLimiter(1, 60_000);
		limiter.consume('s1', 0);
		expect(() => limiter.consume('s1', 1)).toThrow();
		expect(() => limiter.consume('s2', 1)).not.toThrow();
	});

	it('默认上限与共享常量一致', () => {
		const limiter = createHintLimiter();
		for (let index = 0; index < HINT_MAX_ATTEMPTS; index++) {
			limiter.consume('s1', index);
		}
		expect(() => limiter.consume('s1', HINT_MAX_ATTEMPTS)).toThrow(/最多 5 次/);
	});
});
