/**
 * 复制纯文本（磁力链接）。
 *
 * 优先用 `navigator.clipboard`；它要求安全上下文（https 或 localhost），
 * 局域网 http 打开页面时不一定可用，因此保留 `execCommand` 回退。
 * 两条路都失败时抛错，由调用方给「请手动复制」的提示，不要静默成功。
 */
export async function copyText(value: string) {
	if (navigator.clipboard?.writeText) {
		try {
			await navigator.clipboard.writeText(value);
			return;
		} catch {
			// 权限被拒或非安全上下文：落到下面的兜底
		}
	}
	if (!copyBySelection(value)) {
		throw new Error('当前环境不允许写入剪贴板，请手动复制磁力链接');
	}
}

function copyBySelection(value: string) {
	const textarea = document.createElement('textarea');
	textarea.value = value;
	// 固定在视口内但不可见：定位到屏幕外时部分浏览器不允许选中
	textarea.setAttribute('readonly', '');
	textarea.style.position = 'fixed';
	textarea.style.top = '0';
	textarea.style.left = '0';
	textarea.style.opacity = '0';
	textarea.style.pointerEvents = 'none';
	document.body.appendChild(textarea);
	try {
		textarea.select();
		return document.execCommand('copy');
	} catch {
		return false;
	} finally {
		document.body.removeChild(textarea);
	}
}
