/**
 * 下载引擎的构造入口。
 *
 * 调用方只面对 `DownloadEngine | null`：`null` = 没配引擎（前端据此不渲染「交给下载器」），
 * 配了但地址不合法时也返回 `null` 并在此处记一条告警——不抛错，因为这只是「不能自动下载」，
 * 不影响搜索、复制磁力这些主路径。
 */
import { engineHostOf } from '~shared/download-defaults';
import { createAria2Engine } from './aria2';
import { createQbittorrentEngine } from './qbittorrent';
import type { AppSettings } from '~server/src/settings/store';
import type { DownloadEngine } from './types';

export { infohashOf } from './magnet';
export type { DownloadEngine, DownloadEngineAddInput, DownloadEngineState, DownloadEngineTaskStatus } from './types';

export function engineFromSettings(settings: AppSettings): DownloadEngine | null {
	const engine = settings.download.engine;
	if (engine.kind === 'none' || !engine.url) {
		return null;
	}
	if (engine.kind === 'qbittorrent') {
		return createQbittorrentEngine({
			url: engine.url,
			username: engine.username,
			password: engine.password,
		});
	}
	return createAria2Engine({ url: engine.url, secret: engine.password });
}

/** 引擎配置摘要，只含 host：日志与错误提示里都不该出现凭据 */
export function describeEngine(settings: AppSettings) {
	const engine = settings.download.engine;
	return {
		kind: engine.kind,
		host: engineHostOf(engine.url),
		configured: engine.kind !== 'none' && Boolean(engine.url),
	};
}
