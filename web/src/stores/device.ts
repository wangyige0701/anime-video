import { throttle } from '@wang-yige/utils';
import { isMobileWidth } from '@/utils/device';

/**
 * 视口宽度对应的设备形态。
 *
 * 只决定「渲染哪套导航」，版面细节一律交给 CSS 媒体查询：
 * 断点写两处容易不一致，`utils/device.ts` 里已有测试盯着它和 `$mobile-width` 同步。
 */
export const useDeviceStore = defineStore('device', () => {
	const isMobile = ref(false);
	const isDesktop = ref(true);
	const className = computed(() => {
		return isMobile.value ? 'mobile' : 'desktop';
	});

	function resize() {
		isMobile.value = isMobileWidth(window.innerWidth);
		isDesktop.value = !isMobile.value;
	}

	const resizeFunc = throttle(resize, 300);
	resizeFunc();
	window.addEventListener('resize', resizeFunc);

	return {
		isMobile,
		isDesktop,
		className,
	};
});
