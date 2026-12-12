import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useImageSettingsStore } from '@/stores/imageSettings';
import { compressImageForDisplay } from '@/utils/imageCompress';
import { shimmerPhase } from '@/utils/shimmer';

/**
 * `AppImage` 的状态与资源管理。
 *
 * 组件只负责模板；观察器、异步压缩与清理责任都收在这里（规范要求 hook 明确资源所有权）：
 *
 * - `IntersectionObserver`：进入视口前 400px 就开始加载，滚动快的用户滑到眼前时动画
 *   已经在跑（而不是刚插入、连一次扫光都没看到）；
 * - `ResizeObserver`：容器宽度变化（窗口缩放、响应式断点）时按新尺寸重算；
 * - 异步压缩的竞态：拿到结果时 `src` 已经变了，就不能再往界面上写。
 *
 * 加载状态分四档，占位动画只在 `loading` 时出现：
 * `idle`（未进视口，只露容器底色）→ `loading`（流光占位）→ `ready` → 或 `error`。
 */
export interface AppImageOptions {
	/** 取渲染根元素（el-image 的 `$el`），没挂载时返回 null */
	element: () => HTMLElement | null;
	/** 原图地址（响应式取值） */
	src: () => string;
	/** 是否允许压缩展示图 */
	compress: () => boolean;
	/** 是否延迟到进入视口再加载 */
	lazy: () => boolean;
}

export type AppImagePhase = 'idle' | 'loading' | 'ready' | 'error';

/**
 * 占位图（1×1 透明 GIF）。
 *
 * 不能给 el-image 传空串：它会把空串写进 `<img src="">`，浏览器判定加载失败并渲染
 * 「加载失败」。占位图则永远加载成功，真正的图片地址由压缩结果替换进来。
 */
const EMPTY_SRC = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

/**
 * 占位至少展示多久。
 *
 * 本地图几十毫秒就加载完，若不托底，流光会闪一下就没——比没有动画更难受。
 * 这只影响「占位已出现」的情况，不影响视口外提前加载：提前加载好的图进视口直接是成品。
 */
const MIN_LOADING_MS = 300;

/** 视口外提前量：约一屏卡片的高度，快速滚动时动画已经跑起来 */
const PRELOAD_MARGIN = '400px 0px';

export function useAppImage(options: AppImageOptions) {
	/** 图片压缩阈值由设置页控制，每次压缩都取最新值 */
	const imageSettings = useImageSettingsStore();

	/** 真正交给 `<img>` 的地址：压缩结果、原图，或加载前的占位图 */
	const displaySrc = ref(EMPTY_SRC);
	const phase = ref<AppImagePhase>('idle');
	/** 流光动画的起始相位：与全局时钟对齐，滚动中新出现的占位也在同一段动画里 */
	const shimmerStyle = ref<Record<string, string>>({});

	let disposed = false;
	let visible = false;
	/** 当前加载对应的 src：异步结果回来时用它判断是否已经过期 */
	let loadingSrc = '';
	let loadingStartedAt = 0;
	let readyTimer: number | null = null;
	let intersectionObserver: IntersectionObserver | null = null;
	let resizeObserver: ResizeObserver | null = null;
	let resizeTimer: number | null = null;

	function element() {
		return options.element();
	}

	function clearReadyTimer() {
		if (readyTimer !== null) {
			window.clearTimeout(readyTimer);
			readyTimer = null;
		}
	}

	/**
	 * 开始加载一张图。
	 *
	 * 先亮占位动画，压缩完成后把地址交给 `<img>`，由 `onLoad` / `onError` 收尾。
	 * 压缩返回 `null` 表示「不需要压」，这时直接用原图。
	 */
	async function begin(src: string) {
		if (!src) {
			// 没有封面就是空块，不是错误：容器底色已经表达得很清楚
			phase.value = 'idle';
			return;
		}
		loadingSrc = src;
		loadingStartedAt = performance.now();
		phase.value = 'loading';
		if (options.compress()) {
			shimmerStyle.value = { '--shimmer-phase': shimmerPhase() };
		}
		const host = element();
		const width = host?.clientWidth ?? 0;
		const result =
			options.compress() && width > 0
				? await compressImageForDisplay(src, { displayWidth: width, minBytes: imageSettings.minBytes })
				: null;
		// 图片已经换了、组件已销毁：这次结果属于上一张图，不能往界面上写
		if (disposed || src !== loadingSrc || src !== options.src()) {
			return;
		}
		displaySrc.value = result ? result.url : src;
	}

	/** 容器宽度变化后按新尺寸重压；已经加载好的图不重复折腾 */
	function scheduleResize() {
		if (resizeTimer !== null) {
			window.clearTimeout(resizeTimer);
		}
		resizeTimer = window.setTimeout(() => {
			resizeTimer = null;
			if (!visible || phase.value === 'idle') {
				return;
			}
			const src = options.src();
			if (!src) {
				return;
			}
			// 只重算压缩尺寸，不回到占位态：换地址会让图片闪一下
			void compressImageForDisplay(src, {
				displayWidth: element()?.clientWidth ?? 0,
				minBytes: imageSettings.minBytes,
			}).then((result) => {
				if (!result || disposed || src !== options.src()) {
					return;
				}
				displaySrc.value = result.url;
			});
		}, 200);
	}

	function observe() {
		const host = element();
		if (!host) {
			return;
		}
		resizeObserver = new ResizeObserver(scheduleResize);
		resizeObserver.observe(host);
		if (!options.lazy()) {
			visible = true;
			void begin(options.src());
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
				void begin(options.src());
			},
			// 提前一屏开始：滚动再快，进视口时图已经在加载、动画也在跑
			{ rootMargin: PRELOAD_MARGIN },
		);
		intersectionObserver.observe(host);
	}

	/** 主图加载完成；预览层的加载不会走到这里（它挂在 teleported 的 viewer 里） */
	function markLoaded() {
		// 占位图自己的 load 不代表内容就绪
		if (phase.value !== 'loading' || displaySrc.value === EMPTY_SRC) {
			return;
		}
		const remain = MIN_LOADING_MS - (performance.now() - loadingStartedAt);
		clearReadyTimer();
		if (remain > 0) {
			readyTimer = window.setTimeout(() => {
				readyTimer = null;
				if (phase.value === 'loading') {
					phase.value = 'ready';
				}
			}, remain);
			return;
		}
		phase.value = 'ready';
	}

	function markFailed() {
		if (displaySrc.value === EMPTY_SRC) {
			return;
		}
		clearReadyTimer();
		phase.value = 'error';
	}

	watch(
		() => options.src(),
		(value) => {
			loadingSrc = value;
			clearReadyTimer();
			// 换图时先回到占位：不能把上一张停在界面上让人以为已经加载完
			displaySrc.value = EMPTY_SRC;
			phase.value = 'idle';
			if (visible) {
				void begin(value);
			}
		},
	);

	onMounted(observe);

	onBeforeUnmount(() => {
		disposed = true;
		clearReadyTimer();
		if (resizeTimer !== null) {
			window.clearTimeout(resizeTimer);
			resizeTimer = null;
		}
		intersectionObserver?.disconnect();
		intersectionObserver = null;
		resizeObserver?.disconnect();
		resizeObserver = null;
	});

	return { displaySrc, phase, shimmerStyle, markLoaded, markFailed };
}
