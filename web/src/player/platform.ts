/**
 * 平台适配层：隔离全屏等浏览器 API。
 *
 * 播放器组件不直接访问 `document`，Electron / 安卓 WebView 接入时只需在这里
 * 换成壳层提供的实现。旧版 WebKit 与 iOS 对容器全屏支持不一致，统一做前缀
 * 回退，并在失败时静默返回，不打断播放。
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
function isFullscreen() {
	const doc = getDocument();
	return Boolean(doc && (doc.fullscreenElement ?? doc.webkitFullscreenElement));
}

/** 当前环境是否支持把任意元素切到全屏；iOS Safari 上通常为 false */
function isFullscreenSupported() {
	const doc = getDocument();
	if (!doc) {
		return false;
	}
	return Boolean(doc.fullscreenEnabled || (doc.documentElement as FullscreenElement).webkitRequestFullscreen);
}

async function requestFullscreen(target: HTMLElement | null) {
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

async function exitFullscreen() {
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

async function toggleFullscreen(target: HTMLElement | null) {
	if (isFullscreen()) {
		await exitFullscreen();
	} else {
		await requestFullscreen(target);
	}
}

export const playerPlatform = {
	isFullscreen,
	isFullscreenSupported,
	requestFullscreen,
	exitFullscreen,
	toggleFullscreen,
};
