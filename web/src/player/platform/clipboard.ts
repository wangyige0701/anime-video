/**
 * 剪贴板适配：截图写入依赖 `navigator.clipboard` 与 `ClipboardItem`。
 *
 * 安卓 WebView、非安全上下文等环境缺失其中一项，这里只负责判定并抛出可读
 * 错误，由调用方决定提示文案；壳层可以整体替换 `writeImage`。
 */

function isImageSupported() {
	if (typeof navigator === 'undefined' || typeof ClipboardItem === 'undefined') {
		return false;
	}
	return typeof navigator.clipboard?.write === 'function';
}

async function writeImage(blob: Blob) {
	if (!isImageSupported()) {
		throw new Error('当前环境不支持写入图片到剪贴板');
	}
	const type = blob.type || 'image/png';
	await navigator.clipboard.write([new ClipboardItem({ [type]: blob })]);
}

export const playerClipboard = {
	isImageSupported,
	writeImage,
};
