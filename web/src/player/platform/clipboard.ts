/**
 * 剪贴板适配：截图写入依赖 `navigator.clipboard` 与 `ClipboardItem`。
 *
 * 安卓 WebView 里两条路都可能走不通：`ClipboardItem` 缺失，或者写入被系统拦下。
 * 因此壳存在时优先走原生桥（顺带存一份到相册），失败再退回浏览器 API；两者都
 * 不可用才抛错，由调用方给提示。
 */

import { callNative, getNativeBridge } from '@/native/bridge';

function isClipboardApiSupported() {
	if (typeof navigator === 'undefined' || typeof ClipboardItem === 'undefined') {
		return false;
	}
	return typeof navigator.clipboard?.write === 'function';
}

function isImageSupported() {
	// 桥的能力无法同步探测，壳在就按可用处理：真正失败会退回浏览器 API 并抛可读错误
	if (typeof getNativeBridge()?.saveImage === 'function') {
		return true;
	}
	return isClipboardApiSupported();
}

async function writeImage(blob: Blob) {
	if (await writeImageByNative(blob)) {
		return;
	}
	if (!isClipboardApiSupported()) {
		throw new Error('当前环境不支持写入图片到剪贴板');
	}
	const type = blob.type || 'image/png';
	await navigator.clipboard.write([new ClipboardItem({ [type]: blob })]);
}

/** 走壳的剪贴板与相册；桥不存在或失败时返回 false，交给浏览器 API */
async function writeImageByNative(blob: Blob) {
	if (typeof getNativeBridge()?.saveImage !== 'function') {
		return false;
	}
	const base64 = await blobToBase64(blob);
	if (!base64) {
		return false;
	}
	return callNative((bridge) => bridge.saveImage(base64))?.ok === true;
}

function blobToBase64(blob: Blob) {
	return new Promise<string | null>((resolve) => {
		const reader = new FileReader();
		reader.onerror = () => resolve(null);
		// dataURL 形如 `data:image/png;base64,xxxx`，桥侧只要逗号之后的内容
		reader.onload = () => {
			const result = typeof reader.result === 'string' ? reader.result : '';
			const index = result.indexOf(',');
			resolve(index >= 0 ? result.slice(index + 1) : null);
		};
		reader.readAsDataURL(blob);
	});
}

export const playerClipboard = {
	isImageSupported,
	writeImage,
};
