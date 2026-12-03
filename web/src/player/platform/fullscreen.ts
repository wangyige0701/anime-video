/**
 * 全屏适配：标准 API 与 WebKit 前缀回退。
 *
 * 旧版 WebKit 与 iOS 对容器全屏支持不一致，统一做前缀回退，并在失败时静默
 * 返回，不打断播放。
 */

interface FullscreenDocument extends Document {
	webkitFullscreenElement?: Element | null;
	webkitExitFullscreen?: () => Promise<void> | void;
}

interface FullscreenElement extends HTMLElement {
	webkitRequestFullscreen?: (options?: FullscreenOptions) => Promise<void> | void;
}

function getDocument() {
	return typeof document === 'undefined' ? null : (document as FullscreenDocument);
}

/** 是否处于全屏；标准属性与 WebKit 前缀属性都算 */
function isActive() {
	const doc = getDocument();
	return Boolean(doc && (doc.fullscreenElement ?? doc.webkitFullscreenElement));
}

/**
 * 当前处于全屏的元素。
 *
 * 全屏时浏览器只渲染全屏元素的子树：抽屉、提示这类 teleport 浮层必须挂到它下面，
 * 挂到 `body` 会完全看不见。没有全屏时返回 `null`。
 */
function getElement() {
	const doc = getDocument();
	const element = doc?.fullscreenElement ?? doc?.webkitFullscreenElement ?? null;
	return element instanceof HTMLElement ? element : null;
}

/** 当前环境是否支持把任意元素切到全屏；iOS Safari 上通常为 false */
function isSupported() {
	const doc = getDocument();
	if (!doc) {
		return false;
	}
	return Boolean(doc.fullscreenEnabled || (doc.documentElement as FullscreenElement).webkitRequestFullscreen);
}

async function request(target: HTMLElement | null) {
	const element = target as FullscreenElement | null;
	if (!element) {
		return;
	}
	try {
		if (element.requestFullscreen) {
			await element.requestFullscreen();
		} else if (element.webkitRequestFullscreen) {
			await element.webkitRequestFullscreen();
		}
	} catch {
		// 缺少用户手势或环境不支持容器全屏时保持原状
	}
}

async function exit() {
	const doc = getDocument();
	if (!doc) {
		return;
	}
	try {
		if (doc.fullscreenElement) {
			await doc.exitFullscreen();
		} else if (doc.webkitFullscreenElement && doc.webkitExitFullscreen) {
			await doc.webkitExitFullscreen();
		}
	} catch {
		// 已经退出或当前上下文不允许退出
	}
}

async function toggle(target: HTMLElement | null) {
	if (isActive()) {
		await exit();
	} else {
		await request(target);
	}
}

/**
 * 订阅全屏状态变化。
 *
 * 组件不直接挂 `fullscreenchange`：状态只认浏览器事件，命令层与按钮都读同一份
 * store 标记，壳层替换实现时也只需改这里。
 */
function onChange(handler: () => void) {
	const doc = getDocument();
	if (!doc) {
		return () => {};
	}
	doc.addEventListener('fullscreenchange', handler);
	doc.addEventListener('webkitfullscreenchange', handler);
	return () => {
		doc.removeEventListener('fullscreenchange', handler);
		doc.removeEventListener('webkitfullscreenchange', handler);
	};
}

export const playerFullscreen = {
	isActive,
	getElement,
	isSupported,
	request,
	exit,
	toggle,
	onChange,
};
