import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useImageSettingsStore } from '@/stores/imageSettings';
import { compressImageForDisplay, peekCompressedImage } from '@/utils/imageCompress';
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

/**
 * 最近的滚动祖先。
 *
 * `rootMargin` 只在 `root` 是滚动容器时才向外扩：默认 `root: null`（视口）时，目标会先被
 * 中间那层 `overflow: auto` 的滚动容器裁掉，`400px` 的提前量完全失效——图片只会在真正滚到
 * 眼前时才加载，快速滚动还会因为「一直在裁切区外」而不触发任何回调，卡片停在占位上。
 * 实测：视口下方 329px 的卡片，`root: null + 400px` 判不相交，`root: 滚动容器 + 400px` 才相交。
 */
function nearestScrollParent(node: HTMLElement | null): HTMLElement | null {
	let parent = node?.parentElement ?? null;
	while (parent) {
		const style = getComputedStyle(parent);
		const scrollable = /(auto|scroll|overlay)/.test(style.overflowY) || /(auto|scroll)/.test(style.overflowX);
		if (scrollable && parent.scrollHeight > parent.clientHeight + 1) {
			return parent;
		}
		parent = parent.parentElement;
	}
	return null;
}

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
	/**
	 * 已经在这个组件里完整显示过的 src。
	 *
	 * 同一张图被换回来（A → B → A）时跳过占位动画：图片还在浏览器缓存里，
	 * 再闪一下流光反而像「重新加载」。
	 */
	let warmSrc = '';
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
	 *
	 * 已经压过的图（列表点进详情、同一张图再挂载）直接从缓存里取 URL，跳过占位动画——
	 * 挂载 blob 只要几毫秒，这时再闪一下流光反而更突兀。
	 */
	async function begin(src: string) {
		if (!src) {
			// 没有封面就是空块，不是错误：容器底色已经表达得很清楚
			phase.value = 'idle';
			return;
		}
		loadingSrc = src;
		loadingStartedAt = performance.now();
		const host = element();
		const width = host?.clientWidth ?? 0;
		const { minBytes, pixelRatio } = imageSettings;
		const warm =
			options.compress() && width > 0
				? peekCompressedImage(src, { displayWidth: width, minBytes, pixelRatio })
				: null;
		// 这张图已经压好或在本组件显示过：直接挂回去，不回到占位态
		if (warm || src === warmSrc) {
			displaySrc.value = warm ? warm.url : src;
			phase.value = 'ready';
			warmSrc = src;
			return;
		}
		phase.value = 'loading';
		if (options.compress()) {
			shimmerStyle.value = { '--shimmer-phase': shimmerPhase() };
		}
		const result =
			options.compress() && width > 0
				? await compressImageForDisplay(src, { displayWidth: width, minBytes, pixelRatio })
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
				pixelRatio: imageSettings.pixelRatio,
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
			// `root` 必须是滚动容器，否则提前量会被中间那层 overflow 裁掉（见 nearestScrollParent）
			{ root: nearestScrollParent(host), rootMargin: PRELOAD_MARGIN },
		);
		intersectionObserver.observe(host);
	}

	/** 主图加载完成；预览层的加载不会走到这里（它挂在 teleported 的 viewer 里） */
	function markLoaded() {
		// 占位图自己的 load 不代表内容就绪
		if (phase.value !== 'loading' || displaySrc.value === EMPTY_SRC) {
			return;
		}
		const settle = () => {
			// 期间换了图：不能把 ready 写回去，也不能覆盖 warmSrc
			if (phase.value !== 'loading') {
				return;
			}
			phase.value = 'ready';
			warmSrc = loadingSrc;
		};
		const remain = MIN_LOADING_MS - (performance.now() - loadingStartedAt);
		clearReadyTimer();
		if (remain > 0) {
			readyTimer = window.setTimeout(() => {
				readyTimer = null;
				settle();
			}, remain);
			return;
		}
		settle();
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
