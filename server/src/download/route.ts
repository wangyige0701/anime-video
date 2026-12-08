import type { Middleware } from 'koa';
import { Status } from '~shared/http-status';
import { openDownloadStream, readDownloadInfo } from './info';
import { renderDownloadPage } from './page';

/**
 * 下载路由。
 *
 * 单独挂在 Web 服务上、且**必须注册在 history fallback 之前**：否则 `/download`
 * 会被当成前端路由改写回 `index.html`。
 *
 * 只认三个固定路径，不接受任何来自 URL 的文件名，路径穿越没有入口。
 */
export type DownloadRoute = 'page' | 'apk' | 'version';

export function matchDownloadRoute(pathname: string): DownloadRoute | null {
	if (pathname === '/download' || pathname === '/download/') {
		return 'page';
	}
	if (pathname === '/download/app.apk') {
		return 'apk';
	}
	if (pathname === '/download/version.json') {
		return 'version';
	}
	return null;
}

export function downloadFiles(): Middleware {
	return async (ctx, next) => {
		const route = matchDownloadRoute(ctx.path);
		if (!route) {
			return await next();
		}
		if (ctx.method !== 'GET' && ctx.method !== 'HEAD') {
			ctx.status = Status.MethodNotAllowed;
			ctx.set('Allow', 'GET, HEAD');
			ctx.body = 'Method Not Allowed';
			return;
		}

		const info = await readDownloadInfo();
		// 安装包会被直接替换，任何缓存都可能让用户拿到旧包
		ctx.set('Cache-Control', 'no-store');

		if (route === 'page') {
			ctx.type = 'html';
			ctx.body = renderDownloadPage(info);
			return;
		}

		if (route === 'version') {
			ctx.type = 'json';
			ctx.body = {
				available: info.available,
				version: info.version,
				notes: info.notes,
				sizeBytes: info.sizeBytes,
				updatedAt: info.updatedAt,
				sha256: info.sha256,
				fileName: info.fileName,
			};
			return;
		}

		if (!info.available || !info.filePath) {
			ctx.status = Status.NotFound;
			ctx.body = '安装包尚未提供';
			return;
		}

		// 附件名用目录里那个包的本名（`本地动画.apk`），用户拿到的文件和构建产物同名；
		// `filename=` 是给不认 `filename*` 的老客户端的 ASCII 兜底，中文只放进后者
		const asciiName = `anime-video-${info.version ?? 'latest'}.apk`;
		ctx.type = 'application/vnd.android.package-archive';
		ctx.set(
			'Content-Disposition',
			`attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(info.fileName)}`,
		);
		if (ctx.method === 'HEAD') {
			// Koa 把 null body 归一成 204，HEAD 要的是「200 + 正确的 Content-Length」
			ctx.body = Buffer.alloc(0);
			ctx.set('Content-Length', String(info.sizeBytes));
			ctx.status = Status.Success;
			return;
		}
		ctx.status = Status.Success;
		ctx.length = info.sizeBytes;
		// 路径由 `readDownloadInfo()` 在服务端选定，URL 里没有文件名可拼
		ctx.body = openDownloadStream(info.filePath);
	};
}
