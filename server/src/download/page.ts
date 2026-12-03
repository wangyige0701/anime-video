import type { DownloadInfo } from './info';

/**
 * 下载页。
 *
 * 服务端直接渲染 HTML，不引外部资源、不加构建步骤：手机在局域网点开就能看到，
 * 断网也不影响样式。页面里不放服务器绝对路径——这一页任何内网设备都能访问，
 * 路径会带上 Windows 用户名。
 */
export function renderDownloadPage(info: DownloadInfo) {
	const title = '动画管理服务 · 安卓客户端';
	const detail = info.available
		? `<p class="meta">${[
				info.version ? `版本 ${escapeHtml(info.version)}` : '',
				formatSize(info.sizeBytes),
				info.updatedAt ? `${formatDate(info.updatedAt)} 更新` : '',
			]
				.filter(Boolean)
				.join(' · ')}</p>`
		: '';

	const notes = info.available && info.notes ? `<p class="notes">${escapeHtml(info.notes)}</p>` : '';

	const action = info.available
		? `<a class="button" href="/download/app.apk" rel="nofollow">下载安装包</a>
			<p class="hint">下载完成后在手机上打开安装；首次打开需要与电脑配对。</p>
			<p class="hint">不装客户端也可以：把地址栏里的 <code>/download</code> 去掉，打开网页版后直接输入配对码。</p>`
		: `<span class="button disabled">尚未提供安装包</span>
			<p class="hint">电脑上把安装包放到下载目录后刷新本页即可。</p>`;

	return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<title>${title}</title>
<style>
:root { color-scheme: dark; }
* { box-sizing: border-box; }
body {
	margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
	padding: 24px; background: #14161a; color: #e8eaed;
	font-family: system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
}
main {
	width: 100%; max-width: 420px; padding: 28px 24px; border-radius: 16px;
	background: #1c1f26; border: 1px solid #2a2f3a;
	box-shadow: 0 12px 40px rgb(0 0 0 / 35%);
}
h1 { margin: 0 0 6px; font-size: 20px; font-weight: 600; }
.sub { margin: 0 0 20px; font-size: 13px; color: #9aa4b2; }
.meta { margin: 0 0 16px; font-size: 13px; color: #9aa4b2; }
.notes { margin: 0 0 16px; font-size: 13px; line-height: 1.6; color: #c4cbd6; white-space: pre-wrap; }
.button {
	display: block; width: 100%; padding: 13px 16px; border-radius: 10px;
	background: #3b82f6; color: #fff; text-align: center; text-decoration: none;
	font-size: 15px; font-weight: 600; border: 0;
}
.button:hover { background: #2f74e0; }
.button.disabled { background: #2a2f3a; color: #6f7987; cursor: default; }
.hint { margin: 14px 0 0; font-size: 12px; line-height: 1.7; color: #8b94a1; }
.hint code { padding: 1px 5px; border-radius: 4px; background: #2a2f3a; color: #c4cbd6; font-size: 11px; }
.footer { margin: 22px 0 0; padding-top: 16px; border-top: 1px solid #2a2f3a; font-size: 12px; color: #6f7987; line-height: 1.7; }
</style>
</head>
<body>
<main>
	<h1>动画管理服务</h1>
	<p class="sub">安卓客户端</p>
	${detail}
	${notes}
	${action}
	<p class="footer">
		手机需要与运行服务的电脑处于同一局域网；<br>
		安装后按提示输入配对码即可开始使用；<br>
		也可以在浏览器里打开网页，直接输入配对码。
	</p>
</main>
</body>
</html>`;
}

function formatSize(bytes: number) {
	if (!bytes) {
		return '';
	}
	const megabytes = bytes / (1024 * 1024);
	return megabytes >= 1 ? `${megabytes.toFixed(1)} MB` : `${Math.max(Math.round(bytes / 1024), 1)} KB`;
}

function formatDate(iso: string) {
	return iso.slice(0, 10);
}

function escapeHtml(value: string) {
	return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
