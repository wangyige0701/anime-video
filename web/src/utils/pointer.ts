import { ref } from 'vue';

/**
 * 粗指针（触屏）探测。
 *
 * 用 `(hover: none)` 而不是「宽度小于 768」：横屏手机宽 812，按宽度会判成桌面，
 * 而它同样没有鼠标悬停能力。这里只回答「有没有真正的 hover」。
 *
 * 做成模块级单例：`matchMedia` 的结果与视口无关、监听器只需要注册一次，
 * 每个组件各建一份既浪费又容易在卸载时漏摘。
 */
export const COARSE_POINTER_QUERY = '(hover: none)';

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
