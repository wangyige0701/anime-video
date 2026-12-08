/**
 * 蜜柑请求配置。
 *
 * 来源只有用户设置（`src/settings/store.ts` 的 `download.mikan`），与 Bangumi 完全同构：
 * `proxy` 空串 = 直连，且**不回落到** `bangumi.proxy` / `ai.proxy`。三个服务的出网路径
 * 彼此隔离，换一个不会影响另一个——这条是有意设计，不要为了「省一个输入框」合并。
 */
import { normalizeMikanBaseUrl } from '~shared/download-defaults';
import { normalizeConcurrency, normalizeTimeout, DEFAULT_SETTINGS, readSettings } from '~server/src/settings/store';
import type { DownloadSettings } from '~server/src/settings/store';

export interface MikanConfig {
	baseUrl: string;
	proxy: string;
	timeout: number;
	/** 同时进行的上游请求数上限 */
	concurrency: number;
}

/** 纯函数：把用户设置归一化成请求参数，便于直接以普通对象测试 */
export function resolveMikanConfig(mikan: DownloadSettings['mikan']): MikanConfig {
	const defaults = DEFAULT_SETTINGS.download.mikan;
	return {
		// 空值/结尾斜杠都在这里兜住：拼路径时不再关心双斜杠
		baseUrl: normalizeMikanBaseUrl(mikan.baseUrl),
		proxy: mikan.proxy.trim(),
		timeout: normalizeTimeout(mikan.timeout, defaults.timeout),
		concurrency: normalizeConcurrency(mikan.concurrency, defaults.concurrency),
	};
}

/** 读取当前生效的蜜柑配置；设置更新后下一次调用即可拿到新值 */
export async function getMikanConfig(): Promise<MikanConfig> {
	return resolveMikanConfig((await readSettings()).download.mikan);
}
