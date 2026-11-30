import { describe, expect, it } from 'vitest';
import { createSourceTracker } from '@/player/transport/source';

describe('createSourceTracker', () => {
	it('新版本开始加载后，旧源的事件立即失效', () => {
		const tracker = createSourceTracker();
		const first = tracker.next();
		tracker.activate(first, 'a.m3u8');
		expect(tracker.isCurrent('a.m3u8')).toBe(true);

		// 下一次切源已经递增版本，旧回调不能再改状态
		tracker.next();
		expect(tracker.isCurrent('a.m3u8')).toBe(false);

		const second = tracker.next();
		tracker.activate(second, 'b.m3u8');
		expect(tracker.isCurrent('b.m3u8')).toBe(true);
		expect(tracker.isCurrent('a.m3u8')).toBe(false);
	});

	it('地址不匹配时视为旧源，缺省地址只比较版本', () => {
		const tracker = createSourceTracker();
		tracker.activate(tracker.next(), 'a.m3u8');
		expect(tracker.isCurrent('b.m3u8')).toBe(false);
		expect(tracker.isCurrent()).toBe(true);
	});

	it('clear 之后任何事件都不再命中', () => {
		const tracker = createSourceTracker();
		const version = tracker.next();
		tracker.activate(version, 'a.m3u8');
		tracker.clear();
		expect(tracker.isCurrent()).toBe(false);
		expect(tracker.isCurrent('a.m3u8')).toBe(false);
	});
});

describe('createMediaTransport', () => {
	it('hls 与原生 HLS 都不支持时返回 null', async () => {
		const { createMediaTransport } = await import('@/player/transport/html5');
		const transport = createMediaTransport(
			{} as HTMLVideoElement,
			{ hls: false, nativeHls: false },
			{ onError: () => void 0, onPreviewAvailable: () => void 0 },
		);
		expect(transport).toBeNull();
	});
});
