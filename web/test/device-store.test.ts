import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';

/**
 * 设备形态必须跟着视口即时切换。
 *
 * 回到这条测试的原因：store 原先监听 `resize` 再套 300ms 节流，而从手机尺寸切回
 * 桌面尺寸浏览器只派发**一次** `resize`，节流器没有尾调用，那次就被丢掉了——
 * 布局停在移动端，用户得再拖一下窗口才恢复。现在判定直接来自媒体查询的 `change`，
 * 这里模拟「一次变化只派发一次」，确认一次就够。
 */

/** 假的 `matchMedia`：记录 change 回调，按需触发，`window.innerWidth` 一起变 */
function stubViewport(narrow: boolean) {
	const listeners: Array<(event: { matches: boolean }) => void> = [];
	const media = {
		matches: narrow,
		addEventListener(type: string, callback: (event: { matches: boolean }) => void) {
			if (type === 'change') {
				listeners.push(callback);
			}
		},
	};
	const view = {
		innerWidth: narrow ? 375 : 1440,
		matchMedia: () => media,
	};
	vi.stubGlobal('window', view);
	return {
		/** 模拟视口尺寸变化：媒体查询只派发一次 change，不额外触发 resize */
		resize(nextNarrow: boolean) {
			view.innerWidth = nextNarrow ? 375 : 1440;
			media.matches = nextNarrow;
			for (const listener of listeners) {
				listener({ matches: nextNarrow });
			}
		},
	};
}

describe('设备形态', () => {
	beforeEach(() => {
		vi.resetModules();
		setActivePinia(createPinia());
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('初始化按当前视口判定', async () => {
		stubViewport(true);
		const { useDeviceStore } = await import('@/stores/device');
		const store = useDeviceStore();
		expect(store.isMobile).toBe(true);
		expect(store.isDesktop).toBe(false);
		expect(store.className).toBe('mobile');
	});

	it('手机切回桌面：一次 change 就切换，不需要再拖窗口', async () => {
		const viewport = stubViewport(true);
		const { useDeviceStore } = await import('@/stores/device');
		const store = useDeviceStore();
		expect(store.className).toBe('mobile');
		// 监听器在 post 阶段注册，等一拍再模拟变化
		await nextTick();

		viewport.resize(false);
		expect(store.isMobile).toBe(false);
		expect(store.isDesktop).toBe(true);
		expect(store.className).toBe('desktop');
	});

	it('桌面切回手机：同样即时生效', async () => {
		const viewport = stubViewport(false);
		const { useDeviceStore } = await import('@/stores/device');
		const store = useDeviceStore();
		expect(store.className).toBe('desktop');
		await nextTick();

		viewport.resize(true);
		expect(store.isMobile).toBe(true);
		expect(store.className).toBe('mobile');
	});
});
