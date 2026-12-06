import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EVENT_NAMES } from '~shared/events';
import { eventBus } from '~server/src/event/bus';
import {
	bindSystemInfoBroadcast,
	SYSTEM_INFO_INTERVAL_MS,
	SystemInfoBroadcaster,
	type SystemInfo,
	type SystemInfoEvent,
} from '~server/src/system/broadcast';

const SAMPLE: SystemInfo = {
	cpu: { usagePercentage: 12.5 },
	memory: { total: 100, used: 40, free: 60, available: 55, usagePercentage: 40 },
};

function collectEvents() {
	const events: SystemInfoEvent[] = [];
	eventBus.on(EVENT_NAMES.systemInfo, (payload) => events.push(payload as SystemInfoEvent));
	return events;
}

/** 取出第一条必须是 `system` 的载荷，顺带完成类型收窄 */
function systemEvent(events: SystemInfoEvent[], index = 0) {
	const event = events[index];
	if (event?.type !== 'system') {
		throw new Error(`第 ${index} 条不是 system 事件：${JSON.stringify(event)}`);
	}
	return event;
}

describe('SystemInfoBroadcaster', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		eventBus.reset();
	});

	afterEach(() => {
		vi.useRealTimers();
		eventBus.reset();
	});

	it('start 立即采一次，之后按周期继续', async () => {
		const collect = vi.fn(async () => SAMPLE);
		const broadcaster = new SystemInfoBroadcaster(collect);
		const events = collectEvents();

		broadcaster.start();
		await vi.advanceTimersByTimeAsync(0);
		// 新订阅者已经在等，等一个周期才出第一个数会显得卡
		expect(collect).toHaveBeenCalledTimes(1);
		expect(systemEvent(events).data.data).toEqual(SAMPLE);

		await vi.advanceTimersByTimeAsync(SYSTEM_INFO_INTERVAL_MS);
		expect(collect).toHaveBeenCalledTimes(2);
		broadcaster.stop();
	});

	it('重复 start 不会开出第二条循环', async () => {
		const collect = vi.fn(async () => SAMPLE);
		const broadcaster = new SystemInfoBroadcaster(collect);
		collectEvents();

		broadcaster.start();
		broadcaster.start();
		await vi.advanceTimersByTimeAsync(0);
		expect(collect).toHaveBeenCalledTimes(1);

		await vi.advanceTimersByTimeAsync(SYSTEM_INFO_INTERVAL_MS);
		expect(collect).toHaveBeenCalledTimes(2);
		broadcaster.stop();
	});

	it('上一轮没结束时不会并发下一轮', async () => {
		let finish: ((value: SystemInfo) => void) | undefined;
		const collect = vi.fn(
			() =>
				new Promise<SystemInfo>((resolve) => {
					finish = resolve;
				}),
		);
		const broadcaster = new SystemInfoBroadcaster(collect);
		collectEvents();

		broadcaster.start();
		// 采集卡住时即使时间已经过去几轮，也不该再发第二次请求
		await vi.advanceTimersByTimeAsync(SYSTEM_INFO_INTERVAL_MS * 3);
		expect(collect).toHaveBeenCalledTimes(1);

		finish?.(SAMPLE);
		await vi.advanceTimersByTimeAsync(0);
		await vi.advanceTimersByTimeAsync(SYSTEM_INFO_INTERVAL_MS);
		expect(collect).toHaveBeenCalledTimes(2);
		broadcaster.stop();
	});

	it('采集失败推 error 事件，但循环继续', async () => {
		const collect = vi
			.fn<() => Promise<SystemInfo>>()
			.mockRejectedValueOnce(new Error('cpu unavailable'))
			.mockResolvedValue(SAMPLE);
		const broadcaster = new SystemInfoBroadcaster(collect);
		const events = collectEvents();

		broadcaster.start();
		await vi.advanceTimersByTimeAsync(0);
		expect(events[0]).toEqual({ type: 'error', data: { message: 'cpu unavailable' } });

		await vi.advanceTimersByTimeAsync(SYSTEM_INFO_INTERVAL_MS);
		expect(systemEvent(events, 1).data.success).toBe(true);
		broadcaster.stop();
	});

	it('stop 之后不再采集', async () => {
		const collect = vi.fn(async () => SAMPLE);
		const broadcaster = new SystemInfoBroadcaster(collect);
		collectEvents();

		broadcaster.start();
		await vi.advanceTimersByTimeAsync(0);
		broadcaster.stop();

		await vi.advanceTimersByTimeAsync(SYSTEM_INFO_INTERVAL_MS * 3);
		expect(collect).toHaveBeenCalledTimes(1);
	});
});

describe('bindSystemInfoBroadcast', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		eventBus.reset();
	});

	afterEach(() => {
		vi.useRealTimers();
		eventBus.reset();
	});

	it('有订阅者才启动，最后一个离开就停', async () => {
		const collect = vi.fn(async () => SAMPLE);
		const broadcaster = new SystemInfoBroadcaster(collect);
		const unbind = bindSystemInfoBroadcast(broadcaster);

		// 没有任何订阅者时不该采集
		await vi.advanceTimersByTimeAsync(SYSTEM_INFO_INTERVAL_MS);
		expect(collect).not.toHaveBeenCalled();

		const off = eventBus.on(EVENT_NAMES.systemInfo, () => {});
		await vi.advanceTimersByTimeAsync(0);
		expect(collect).toHaveBeenCalledTimes(1);

		off();
		await vi.advanceTimersByTimeAsync(0);
		await vi.advanceTimersByTimeAsync(SYSTEM_INFO_INTERVAL_MS * 2);
		expect(collect).toHaveBeenCalledTimes(1);

		unbind();
	});

	it('多个订阅者只维持一条采集循环，全部离开后才停', async () => {
		const collect = vi.fn(async () => SAMPLE);
		const broadcaster = new SystemInfoBroadcaster(collect);
		const unbind = bindSystemInfoBroadcast(broadcaster);

		const offA = eventBus.on(EVENT_NAMES.systemInfo, () => {});
		const offB = eventBus.on(EVENT_NAMES.systemInfo, () => {});
		await vi.advanceTimersByTimeAsync(0);
		expect(collect).toHaveBeenCalledTimes(1);

		offA();
		await vi.advanceTimersByTimeAsync(SYSTEM_INFO_INTERVAL_MS);
		// 还剩一个订阅者，继续采
		expect(collect).toHaveBeenCalledTimes(2);

		offB();
		await vi.advanceTimersByTimeAsync(0);
		await vi.advanceTimersByTimeAsync(SYSTEM_INFO_INTERVAL_MS * 2);
		expect(collect).toHaveBeenCalledTimes(2);

		unbind();
	});
});
