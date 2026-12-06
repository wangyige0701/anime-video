import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eventBus } from '~server/src/event/bus';

describe('事件总线', () => {
	beforeEach(() => {
		eventBus.reset();
	});

	it('按类型分发，不串到别的类型', () => {
		const a = vi.fn();
		const b = vi.fn();
		eventBus.on('a', a);
		eventBus.on('b', b);

		eventBus.emit('a', { value: 1 });
		expect(a).toHaveBeenCalledWith({ value: 1 });
		expect(b).not.toHaveBeenCalled();
	});

	it('退订后不再收到，重复退订是安全的', () => {
		const handler = vi.fn();
		const off = eventBus.on('a', handler);
		eventBus.emit('a', 1);
		off();
		off();
		eventBus.emit('a', 2);
		expect(handler).toHaveBeenCalledTimes(1);
	});

	it('记住每种类型的最近一次数据，供新连接补发', () => {
		eventBus.emit('a', { id: 1 });
		eventBus.emit('a', { id: 2 });
		expect(eventBus.latestOf('a')).toEqual({ id: 2 });
		expect(eventBus.latestOf('b')).toBeUndefined();
	});

	it('订阅数变化会回调，注册时先报一次当前数量', () => {
		const counts: number[] = [];
		eventBus.onCount('a', (count) => counts.push(count));

		const offFirst = eventBus.on('a', () => {});
		const offSecond = eventBus.on('a', () => {});
		offFirst();
		offSecond();

		expect(counts).toEqual([0, 1, 2, 1, 0]);
	});

	it('单个订阅者抛错不影响其它订阅者', () => {
		const good = vi.fn();
		eventBus.on('a', () => {
			throw new Error('write failed');
		});
		eventBus.on('a', good);
		expect(() => eventBus.emit('a', 1)).not.toThrow();
		expect(good).toHaveBeenCalledWith(1);
	});
});
