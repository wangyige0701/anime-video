import { defineStore } from 'pinia';
import { computed } from 'vue';
import { useMobileWidth } from '@/utils/device';

/**
 * 视口宽度对应的设备形态。
 *
 * 只决定「渲染哪套导航」，版面细节一律交给 CSS 媒体查询：断点写两处容易不一致，
 * `utils/device.ts` 里已有测试盯着它和 `$mobile-width` 同步。
 *
 * 判定直接用媒体查询（`useMobileWidth()`），不再监听 `resize` 再手写节流：
 * 从手机尺寸切回桌面尺寸时浏览器只派发**一次** `resize`，而节流器会把落在窗口期内
 * 的那次直接丢掉（没有尾调用），于是布局停在移动端形态，要再拖一下窗口才恢复。
 * 媒体查询的 `change` 每次真实变化都来一次，既不用防抖也不会漏。
 */
export const useDeviceStore = defineStore('device', () => {
	const isMobile = useMobileWidth();
	const isDesktop = computed(() => !isMobile.value);
	const className = computed(() => {
		return isMobile.value ? 'mobile' : 'desktop';
	});

	return {
		isMobile,
		isDesktop,
		className,
	};
});
