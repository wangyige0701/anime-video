import { computed, ref } from 'vue';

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

/**
 * 粗指针（触屏）探测。
 *
 * 用 `(hover: none)` 而不是「宽度小于 768」：横屏手机宽 812，按宽度会判成桌面，
 * 而它同样没有鼠标悬停能力。这里只回答「有没有真正的 hover」。
 *
 * 做成模块级单例：`matchMedia` 的结果与视口无关、监听器只需要注册一次，
 * 每个组件各建一份既浪费又容易在卸载时漏摘。
 */
function createCoarsePointerRef() {
	if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
		return ref(false);
	}
	const query = window.matchMedia(COARSE_POINTER_QUERY);
	const coarse = ref(query.matches);
	query.addEventListener('change', (event) => {
		coarse.value = event.matches;
	});
	return coarse;
}

const coarsePointer = createCoarsePointerRef();

/** 是否处于「没有 hover」的触屏环境 */
export function useCoarsePointer() {
	return coarsePointer;
}

/**
 * 手机 / 平板的 UA 特征。
 *
 * 不看宽度：横屏手机（812px）比不少平板还宽，按宽度判会把它当成电脑。
 * Android 平板通常不带 `Mobile`，但一定带 `Android`。
 */
const HANDHELD_UA = /Android|iPhone|iPad|iPod|HarmonyOS|Mobile/i;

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
	return HANDHELD_UA.test(navigator.userAgent);
}

/** 只读判定，供模板条件渲染；UA 不会变，不需要响应式 */
export function usePcOnly() {
	return computed(() => !isHandheldDevice());
}
