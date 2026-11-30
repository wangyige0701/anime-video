import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { playerClipboard } from '../../web/src/player/platform/clipboard';
import { playerFullscreen } from '../../web/src/player/platform/fullscreen';

type Listener = () => void;

/**
 * 文档桩：只实现平台层用到的属性与事件订阅。
 *
 * `emit` 同步派发，平台层的订阅回调本身不做异步等待，测试可以在派发后立刻断言。
 */
function createDocumentStub(options: { hidden?: boolean } = {}) {
	const listeners = new Map<string, Set<Listener>>();
	const doc = {
		hidden: options.hidden ?? false,
		fullscreenElement: null as Element | null,
		fullscreenEnabled: true,
		documentElement: {},
		addEventListener(type: string, handler: Listener) {
			const handlers = listeners.get(type) ?? new Set<Listener>();
			handlers.add(handler);
			listeners.set(type, handlers);
		},
		removeEventListener(type: string, handler: Listener) {
			listeners.get(type)?.delete(handler);
		},
		emit(type: string) {
			for (const handler of [...(listeners.get(type) ?? [])]) {
				handler();
			}
		},
		/** 当前挂在该事件上的回调数量 */
		listenerCount(type: string) {
			return listeners.get(type)?.size ?? 0;
		},
	};
	return doc;
}

function createWakeLockStub() {
	const release = vi.fn().mockResolvedValue(undefined);
	const addEventListener = vi.fn();
	const request = vi.fn().mockResolvedValue({ released: false, release, addEventListener });
	return { request, release, addEventListener };
}

async function loadLifecycle() {
	const { playerLifecycle } = await import('../../web/src/player/platform/lifecycle');
	return playerLifecycle;
}

afterEach(() => {
	vi.unstubAllGlobals();
	vi.resetModules();
});

describe('剪贴板适配', () => {
	it('缺少 ClipboardItem 时判定为不支持', () => {
		vi.stubGlobal('navigator', { clipboard: { write: vi.fn() } });
		vi.stubGlobal('ClipboardItem', undefined);
		expect(playerClipboard.isImageSupported()).toBe(false);
	});

	it('不支持时抛出可读错误', async () => {
		vi.stubGlobal('navigator', {});
		vi.stubGlobal('ClipboardItem', undefined);
		await expect(playerClipboard.writeImage(new Blob(['x'], { type: 'image/png' }))).rejects.toThrow(
			'当前环境不支持写入图片到剪贴板',
		);
	});

	it('按 blob 类型写入剪贴板', async () => {
		const write = vi.fn().mockResolvedValue(undefined);
		const items: Record<string, Blob>[] = [];
		vi.stubGlobal('navigator', { clipboard: { write } });
		vi.stubGlobal(
			'ClipboardItem',
			class {
				constructor(data: Record<string, Blob>) {
					items.push(data);
				}
			},
		);
		const blob = new Blob(['x'], { type: 'image/webp' });
		await playerClipboard.writeImage(blob);
		expect(write).toHaveBeenCalledTimes(1);
		expect(items[0]).toEqual({ 'image/webp': blob });
	});

	it('blob 没有类型时按 png 写入', async () => {
		const write = vi.fn().mockResolvedValue(undefined);
		const items: Record<string, Blob>[] = [];
		vi.stubGlobal('navigator', { clipboard: { write } });
		vi.stubGlobal(
			'ClipboardItem',
			class {
				constructor(data: Record<string, Blob>) {
					items.push(data);
				}
			},
		);
		await playerClipboard.writeImage(new Blob(['x']));
		expect(items[0]).toEqual({ 'image/png': expect.any(Blob) });
	});
});

describe('全屏适配', () => {
	it('没有 document 时视为非全屏且不支持', () => {
		vi.stubGlobal('document', undefined);
		expect(playerFullscreen.isActive()).toBe(false);
		expect(playerFullscreen.isSupported()).toBe(false);
	});

	it('识别 WebKit 前缀的全屏元素', () => {
		const doc = Object.assign(createDocumentStub(), { webkitFullscreenElement: {} });
		vi.stubGlobal('document', doc);
		expect(playerFullscreen.isActive()).toBe(true);
	});

	it('非全屏时切入全屏', async () => {
		const requestFullscreen = vi.fn().mockResolvedValue(undefined);
		vi.stubGlobal('document', createDocumentStub());
		await playerFullscreen.toggle({ requestFullscreen } as unknown as HTMLElement);
		expect(requestFullscreen).toHaveBeenCalledTimes(1);
	});

	it('全屏时退出全屏', async () => {
		const exitFullscreen = vi.fn().mockResolvedValue(undefined);
		const doc = Object.assign(createDocumentStub(), { fullscreenElement: {}, exitFullscreen });
		vi.stubGlobal('document', doc);
		await playerFullscreen.toggle({ requestFullscreen: vi.fn() } as unknown as HTMLElement);
		expect(exitFullscreen).toHaveBeenCalledTimes(1);
	});

	it('前缀实现抛错时静默返回', async () => {
		vi.stubGlobal('document', createDocumentStub());
		const element = { webkitRequestFullscreen: vi.fn().mockRejectedValue(new Error('denied')) };
		await expect(playerFullscreen.toggle(element as unknown as HTMLElement)).resolves.toBeUndefined();
	});

	it('订阅全屏变化后可以取消', () => {
		const doc = createDocumentStub();
		vi.stubGlobal('document', doc);
		const handler = vi.fn();
		const stop = playerFullscreen.onChange(handler);
		expect(doc.listenerCount('fullscreenchange')).toBe(1);
		doc.emit('fullscreenchange');
		expect(handler).toHaveBeenCalledTimes(1);
		stop();
		expect(doc.listenerCount('fullscreenchange')).toBe(0);
		expect(doc.listenerCount('webkitfullscreenchange')).toBe(0);
	});
});

describe('页面生命周期适配', () => {
	beforeEach(() => {
		vi.resetModules();
	});

	it('没有 document 时订阅返回空函数', async () => {
		vi.stubGlobal('document', undefined);
		const lifecycle = await loadLifecycle();
		const off = lifecycle.onHidden(vi.fn());
		expect(typeof off).toBe('function');
		expect(() => off()).not.toThrow();
	});

	it('只在页面隐藏时回调', async () => {
		const doc = createDocumentStub();
		vi.stubGlobal('document', doc);
		const lifecycle = await loadLifecycle();
		const handler = vi.fn();
		lifecycle.onHidden(handler);

		doc.emit('visibilitychange');
		expect(handler).not.toHaveBeenCalled();

		doc.hidden = true;
		doc.emit('visibilitychange');
		expect(handler).toHaveBeenCalledTimes(1);
	});

	it('只在页面可见时回调', async () => {
		const doc = createDocumentStub({ hidden: true });
		vi.stubGlobal('document', doc);
		const lifecycle = await loadLifecycle();
		const handler = vi.fn();
		lifecycle.onVisible(handler);

		doc.emit('visibilitychange');
		expect(handler).not.toHaveBeenCalled();

		doc.hidden = false;
		doc.emit('visibilitychange');
		expect(handler).toHaveBeenCalledTimes(1);
	});

	it('取消订阅后不再回调', async () => {
		const doc = createDocumentStub();
		vi.stubGlobal('document', doc);
		const lifecycle = await loadLifecycle();
		const handler = vi.fn();
		const off = lifecycle.onHidden(handler);
		off();
		doc.hidden = true;
		doc.emit('visibilitychange');
		expect(handler).not.toHaveBeenCalled();
		expect(doc.listenerCount('visibilitychange')).toBe(0);
	});

	it('播放时申请常亮、暂停时释放', async () => {
		const doc = createDocumentStub();
		const wakeLock = createWakeLockStub();
		vi.stubGlobal('document', doc);
		vi.stubGlobal('navigator', { wakeLock });

		const lifecycle = await loadLifecycle();
		await lifecycle.keepAwake(true);
		expect(wakeLock.request).toHaveBeenCalledWith('screen');
		expect(lifecycle.isAwakeKept()).toBe(true);

		await lifecycle.keepAwake(false);
		expect(wakeLock.release).toHaveBeenCalledTimes(1);
		expect(lifecycle.isAwakeKept()).toBe(false);
	});

	it('重复开启只申请一次', async () => {
		vi.stubGlobal('document', createDocumentStub());
		const wakeLock = createWakeLockStub();
		vi.stubGlobal('navigator', { wakeLock });

		const lifecycle = await loadLifecycle();
		await Promise.all([lifecycle.keepAwake(true), lifecycle.keepAwake(true)]);
		await lifecycle.keepAwake(true);
		expect(wakeLock.request).toHaveBeenCalledTimes(1);
	});

	it('缺少唤醒锁能力时不抛错且不持有锁', async () => {
		vi.stubGlobal('document', createDocumentStub());
		vi.stubGlobal('navigator', {});

		const lifecycle = await loadLifecycle();
		await expect(lifecycle.keepAwake(true)).resolves.toBeUndefined();
		expect(lifecycle.isAwakeKept()).toBe(false);
	});

	it('申请被拒时静默失败', async () => {
		vi.stubGlobal('document', createDocumentStub());
		const wakeLock = { request: vi.fn().mockRejectedValue(new Error('denied')) };
		vi.stubGlobal('navigator', { wakeLock });

		const lifecycle = await loadLifecycle();
		await expect(lifecycle.keepAwake(true)).resolves.toBeUndefined();
		expect(lifecycle.isAwakeKept()).toBe(false);
	});

	it('后台不申请，回到前台补齐', async () => {
		const doc = createDocumentStub({ hidden: true });
		const wakeLock = createWakeLockStub();
		vi.stubGlobal('document', doc);
		vi.stubGlobal('navigator', { wakeLock });

		const lifecycle = await loadLifecycle();
		await lifecycle.keepAwake(true);
		expect(wakeLock.request).not.toHaveBeenCalled();

		doc.hidden = false;
		doc.emit('visibilitychange');
		expect(wakeLock.request).toHaveBeenCalledTimes(1);
	});

	it('暂停后回到前台不再申请', async () => {
		const doc = createDocumentStub({ hidden: true });
		const wakeLock = createWakeLockStub();
		vi.stubGlobal('document', doc);
		vi.stubGlobal('navigator', { wakeLock });

		const lifecycle = await loadLifecycle();
		await lifecycle.keepAwake(false);
		doc.hidden = false;
		doc.emit('visibilitychange');
		expect(wakeLock.request).not.toHaveBeenCalled();
	});
});
