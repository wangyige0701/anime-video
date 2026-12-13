import { describe, expect, it, vi } from 'vitest';
import { effectScope } from 'vue';
import { useTimelinePreview } from '@/video/hooks/useTimelinePreview';

/**
 * 预览图加载态不能悬着。
 *
 * 回归背景：请求返回时如果最新时间已经滑出这一格（拖动时几乎必然），旧实现既不排队
 * 下一张、也不清 `previewLoading`，加载态永久为 true；界面上就是转不完的圈。
 * 这里直接构造「请求期间时间滑走」的场景，断言请求落地后加载态一定收掉。
 */

type PreviewGetter = (time: number) => Promise<{ src: string; previewStartTime: number; previewEndTime: number }>;

function setup(getPreviewImage: PreviewGetter) {
	const scope = effectScope();
	const hook = scope.run(() =>
		useTimelinePreview({
			getPreviewImage: () => getPreviewImage,
			source: 'video-a',
			enabled: true,
			debounce: 1,
			dragDebounce: 1,
			getDragging: () => true,
		}),
	);
	if (!hook) {
		throw new Error('hook 未创建');
	}
	return { hook, stop: () => scope.stop() };
}

/**
 * 让出微任务队列，等 flushRequest 走完一轮。
 *
 * 不能用 `setTimeout(0)`：这个用例会把定时器换成假的，那样 `setTimeout` 永远不会自己到点。
 */
async function flush(rounds = 4) {
	for (let index = 0; index < rounds; index += 1) {
		await Promise.resolve();
	}
}

describe('useTimelinePreview', () => {
	it('请求期间时间滑出当前分片，落地后仍然收掉加载态', async () => {
		let resolveFirst: (value: { src: string; previewStartTime: number; previewEndTime: number }) => void = () => {};
		const pending = new Promise<{ src: string; previewStartTime: number; previewEndTime: number }>((resolve) => {
			resolveFirst = resolve;
		});
		const getPreviewImage = vi.fn().mockImplementation(() => pending);
		vi.useFakeTimers();
		const { hook, stop } = setup(getPreviewImage);
		try {
			hook.handleHoverTime(10);
			expect(hook.status.previewLoading).toBe(true);
			// 计时器到点：发出第一张请求
			vi.advanceTimersByTime(2);
			await flush();
			expect(getPreviewImage).toHaveBeenCalledTimes(1);

			// 请求还没回来，时间滑到别处：握手时旧实现就在这一步把加载态留在 true
			hook.handleHoverTime(40);
			expect(hook.status.previewLoading).toBe(true);

			resolveFirst({ src: 'blob:one', previewStartTime: 8, previewEndTime: 12 });
			await flush();
			await flush();

			expect(hook.previewSrc.value).toBe('blob:one');
			expect(hook.status.previewLoading).toBe(false);
		} finally {
			vi.useRealTimers();
			stop();
		}
	});

	it('时间仍在同一分片内时直接复用已有图片，不再请求', async () => {
		const getPreviewImage = vi.fn().mockResolvedValue({ src: 'blob:one', previewStartTime: 8, previewEndTime: 12 });
		vi.useFakeTimers();
		const { hook, stop } = setup(getPreviewImage);
		try {
			hook.handleHoverTime(10);
			vi.advanceTimersByTime(2);
			await flush();
			await flush();
			expect(getPreviewImage).toHaveBeenCalledTimes(1);

			hook.handleHoverTime(11);
			vi.advanceTimersByTime(2);
			await flush();
			expect(getPreviewImage).toHaveBeenCalledTimes(1);
			expect(hook.status.previewLoading).toBe(false);
		} finally {
			vi.useRealTimers();
			stop();
		}
	});

	it('请求失败只清空预览，不把加载态留在 true', async () => {
		const getPreviewImage = vi.fn().mockRejectedValue(new Error('预览图不可用'));
		vi.useFakeTimers();
		const { hook, stop } = setup(getPreviewImage);
		try {
			hook.handleHoverTime(10);
			vi.advanceTimersByTime(2);
			await flush();
			await flush();
			expect(hook.status.previewLoading).toBe(false);
			expect(hook.previewSrc.value).toBeUndefined();
		} finally {
			vi.useRealTimers();
			stop();
		}
	});
});
