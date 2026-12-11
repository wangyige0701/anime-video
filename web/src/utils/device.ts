import { computed } from 'vue';
import { useMediaQuery } from '@vueuse/core';

/**
 * 设备能力的唯一判定入口。
 *
 * 三个维度互不替代，混用会直接判错：
 *
 * | 判定 | 依据 | 回答的问题 |
 * | ---- | ---- | ---- |
 * | `isMobileWidth` | 视口宽度 ≤ 768 | 现在要不要换成窄屏版面 |
 * | `useCoarsePointer` | `(hover: none)` | 这台设备有没有鼠标悬停（横屏手机也命中） |
 * | `isHandheldDevice` | UA + 原生桥 | 这是不是一台手机/平板（与窗口大小无关） |
 *
 * 样式侧的对应入口在 `scss/mixin/device.scss`（`device.mobile` / `device.coarse-pointer`），
 * 断点值只有 `MOBILE_BREAKPOINT` 与 `token.$mobile-width` 两处，测试会校验它们相等。
 */

/** 窄屏断点。必须与 `scss/token.scss` 的 `$mobile-width` 完全一致 */
export const MOBILE_BREAKPOINT = 768;

/** 取「小于等于」而不是「小于」：CSS 的 `max-width: 768px` 本身包含 768 */
export function isMobileWidth(width: number) {
	return width <= MOBILE_BREAKPOINT;
}

export const COARSE_POINTER_QUERY = '(hover: none)';

/** 窄屏媒体查询：与 `scss/mixin/device.scss` 的 `device.mobile` 完全等价 */
export const NARROW_VIEWPORT_QUERY = `(max-width: ${MOBILE_BREAKPOINT}px)`;

/**
 * 粗指针（触屏）探测。
 *
 * 用 `(hover: none)` 而不是「宽度小于 768」：横屏手机宽 812，按宽度会判成桌面，
 * 而它同样没有鼠标悬停能力。这里只回答「有没有真正的 hover」。
 *
 * 媒体查询的订阅交给 VueUse 的 `useMediaQuery`：`matchMedia` 缺失时的降级、SSR 默认值、
 * `change` 监听与卸载清理它都处理了，自己包一层只会多一份要维护的实现。
 * 两个判定都放在模块级：视口与指针能力是全局事实，监听器注册一次就够。
 *
 * 显式传 `window` 而不是用它的默认值：`useMediaQuery` 的默认 window 取自
 * `@vueuse/core` 模块加载那一刻，测试里后桩的 window 就赶不上；这里按本模块导入时
 * 的全局对象取，应用与测试看到的是同一个。
 */
const browserWindow = typeof window === 'undefined' ? void 0 : window;

const coarsePointer = useMediaQuery(COARSE_POINTER_QUERY, { window: browserWindow });

/** 是否处于「没有 hover」的触屏环境 */
export function useCoarsePointer() {
	return coarsePointer;
}

/** 是否处于窄屏版面（宽度小于等于断点） */
const narrowViewport = useMediaQuery(NARROW_VIEWPORT_QUERY, { window: browserWindow });

/**
 * 窄屏版面判定，供设备形态 store（`stores/device.ts`）使用。
 *
 * 用 `matchMedia` 而不是「监听 `resize` + 读 `window.innerWidth`」：`resize` 在窗口
 * 拖拽时一帧派发多次，实现里通常会套节流，而节流器会把窗口期内的事件直接丢掉
 * （不补一次尾调用）。从手机尺寸切回桌面尺寸只派发一次事件，被吞掉之后版面就一直
 * 停在旧的移动端形态，要再拖一下窗口才更新。媒体查询的 `change` 每个真实变化只来一次，
 * 不需要防抖，也不会漏。
 */
export function useMobileWidth() {
	return narrowViewport;
}

/**
 * 紧凑版面：窄屏**或**触屏。
 *
 * 「能不能悬停」与「版面宽不宽」是两个正交的事实，但浮动面板的交互必须二选一：
 * - 宽屏桌面：指针有 hover，悬停即展开，不需要额外按钮；
 * - 其余情况（手机、平板、以及把窗口拖窄的桌面浏览器）：一律点击展开，
 *   否则面板会自己冒出来、还盖住过滤栏里的分段控件。
 *
 * 只看 `(hover: none)` 会漏掉后者的后半段：窄窗口里版面已经是紧凑的两行，
 * 但鼠标仍然有 hover，于是「悬停展开」和「点击展开」同时存在、互相打架。
 */
export function useCompactLayout() {
	return computed(() => narrowViewport.value || coarsePointer.value);
}

/**
 * 手机 / 平板的 UA 特征。
 *
 * 不看宽度：横屏手机（812px）比不少平板还宽，按宽度判会把它当成电脑。
 * Android 平板通常不带 `Mobile`，但一定带 `Android`。
 */
const HANDHELD_UA = /Android|iPhone|iPad|iPod|HarmonyOS|Mobile/i;

/**
 * 浏览器与系统的粗略名称，配对时上报，服务端在设置页据此认出「这台是谁」。
 *
 * 顺序不能乱：Edge 的 UA 里同时有 `Chrome` 和 `Safari`，Chrome 的 UA 里也有 `Safari`，
 * 从最具体的往下判，否则永远只会命中 `Safari`。
 *
 * 只做「够用」的识别：这串文字只出现在设备列表里给人看，不参与任何判定，
 * 识别不出就叫「浏览器」，不必为此维护一张完整的 UA 表。
 */
export function describeBrowser(ua: string) {
	// Edge 三端的产品标记不一样：桌面 `Edg/`、安卓 `EdgA/`、iOS `EdgiOS/`
	const name = /Edg(A|iOS)?\//.test(ua)
		? 'Edge'
		: /OPR\/|Opera/.test(ua)
			? 'Opera'
			: /Firefox|FxiOS/.test(ua)
				? 'Firefox'
				: /Chrome|CriOS/.test(ua)
					? 'Chrome'
					: /Safari/.test(ua)
						? 'Safari'
						: '浏览器';
	const platform = /Android/.test(ua)
		? 'Android'
		: /iPhone|iPad|iPod/.test(ua)
			? 'iOS'
			: /Windows/.test(ua)
				? 'Windows'
				: /Mac OS X|Macintosh/.test(ua)
					? 'macOS'
					: /Linux/.test(ua)
						? 'Linux'
						: '';
	return { name, platform };
}

/**
 * 是否是手持设备（手机 / 平板 / 安卓壳）。
 *
 * 用于「只在电脑上提供的功能」：AI 接口配置、Bangumi 配置与数据同步、配对码查看。
 * 这些操作要么需要文件系统，要么属于服务端管理员的事，手机上不该有入口。
 *
 * 判定只看设备形态，不看窗口大小：把电脑浏览器缩小成手机宽度不该丢功能，
 * 反过来手机横屏也不该多出功能。
 */
export function isHandheldDevice() {
	if (typeof navigator === 'undefined') {
		return false;
	}
	// 原生壳只跑在手机上：UA 可以被定制，桥对象是更直接的证据
	if (typeof window !== 'undefined' && window.__APP_NATIVE__) {
		return true;
	}
	if (HANDHELD_UA.test(navigator.userAgent)) {
		return true;
	}
	/*
	 * iPadOS 13 起 Safari 默认发送桌面 UA（`Macintosh; Intel Mac OS X`），
	 * 上面那条正则里的 `iPad` 永远匹配不到，于是平板上会把「配对码 / AI / Bangumi」
	 * 这些仅限电脑的入口渲染出来——点开只会在服务端的本机校验上失败。
	 *
	 * 触摸点数是可靠的区分：Mac 没有触摸屏（0），iPad 至少 5 点。
	 * Windows 触屏本虽然也有多点触摸，但 UA 不含 `Macintosh`，不会误判。
	 */
	return /Macintosh/.test(navigator.userAgent) && (navigator.maxTouchPoints ?? 0) > 1;
}

/** 只读判定，供模板条件渲染；UA 不会变，不需要响应式 */
export function usePcOnly() {
	return computed(() => !isHandheldDevice());
}
