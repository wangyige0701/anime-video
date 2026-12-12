import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { compressImageForDisplay } from '@/utils/imageCompress';

/**
 * `AppImage` 的状态与资源管理。
 *
 * 组件只负责模板；观察器、异步压缩与清理责任都收在这里（规范要求 hook 明确资源所有权）：
 *
 * - `ResizeObserver`：容器宽度变化（窗口缩放、响应式断点）时按新尺寸重算；
 * - `IntersectionObserver`：进入视口才压缩，一屏几十张图同时解码会连成长任务；
 * - 异步压缩的竞态：拿到结果时 `src` 已经变了，就不能再往界面上写。
 */
export interface AppImageOptions {
	/** 取渲染根元素（el-image 的 `$el`），没挂载时返回 null */
	element: () => HTMLElement | null;
	/** 原图地址（响应式取值） */
	src: () => string;
	/** 是否允许压缩展示图 */
	compress: () => boolean;
	/** 是否延迟到进入视口再压缩 */
	lazy: () => boolean;
}

export function useAppImage(options: AppImageOptions) {
	// 先显示原图：压缩完成后再替换，避免切换图片时留一块空白
	const displaySrc = ref(options.src());

	let disposed = false;
	let visible = false;
	let intersectionObserver: IntersectionObserver | null = null;
	let resizeObserver: ResizeObserver | null = null;
	let resizeTimer: number | null = null;

	/**
	 * 把当前图换成压缩版。
	 *
	 * 宽度取容器实测值：同一张图在列表（183px）与详情页（220px）目标尺寸不同，
	 * 缓存键里带目标宽度，两处各压一份互不干扰。
	 */
	async function upgrade(src: string) {
		if (!options.compress() || !src || disposed) {
			return;
		}
		const element = options.element();
		const width = element?.clientWidth ?? 0;
		// 容器还没布局出来（tab 隐藏、首帧）：等 ResizeObserver 再叫一次
		if (width <= 0) {
			return;
		}
		const result = await compressImageForDisplay(src, { displayWidth: width });
		// 图片已经换了、组件已销毁：这次结果属于上一张图，不能往界面上写
		if (!result || disposed || src !== options.src()) {
			return;
		}
		displaySrc.value = result.url;
	}

	function observe() {
		const element = options.element();
		if (!element || !options.compress()) {
			return;
		}
		resizeObserver = new ResizeObserver(() => {
			if (!visible) {
				return;
			}
			if (resizeTimer !== null) {
				window.clearTimeout(resizeTimer);
			}
			resizeTimer = window.setTimeout(() => {
				resizeTimer = null;
				void upgrade(options.src());
			}, 200);
		});
		resizeObserver.observe(element);
		if (!options.lazy()) {
			visible = true;
			void upgrade(options.src());
			return;
		}
		intersectionObserver = new IntersectionObserver(
			(entries) => {
				if (!entries.some((entry) => entry.isIntersecting)) {
					return;
				}
				visible = true;
				intersectionObserver?.disconnect();
				intersectionObserver = null;
				void upgrade(options.src());
			},
			// 提前一屏开始压：滚动到眼前时已是清晰版本，不会出现「先糊后清」的跳变
			{ rootMargin: '200px' },
		);
		intersectionObserver.observe(element);
	}

	watch(
		() => options.src(),
		(value) => {
			// 立刻回到原图：新图先显示，压缩完成后再替换
			displaySrc.value = value;
			if (visible) {
				void upgrade(value);
			}
		},
	);

	onMounted(observe);

	onBeforeUnmount(() => {
		disposed = true;
		if (resizeTimer !== null) {
			window.clearTimeout(resizeTimer);
			resizeTimer = null;
		}
		intersectionObserver?.disconnect();
		intersectionObserver = null;
		resizeObserver?.disconnect();
		resizeObserver = null;
	});

	return { displaySrc };
}
