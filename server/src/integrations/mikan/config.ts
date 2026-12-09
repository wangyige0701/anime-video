/**
 * 蜜柑请求配置。
 *
 * 来源只有用户设置（`src/settings/store.ts` 的 `download.mikan`），与 Bangumi 完全同构：
 * `proxy` 空串 = 直连，且**不回落到** `bangumi.proxy` / `ai.proxy`。三个服务的出网路径
 * 彼此隔离，换一个不会影响另一个——这条是有意设计，不要为了「省一个输入框」合并。
 */
import { normalizeMikanBaseUrl, isAllowedMikanBaseUrl } from '~shared/download-defaults';
import { normalizeConcurrency, normalizeTimeout, DEFAULT_SETTINGS, readSettings } from '~server/src/settings/store';
import { ApiError } from '~server/src/error';
import { Status } from '~shared/http-status';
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

/**
 * 基址兜底校验。
 *
 * 设置接口已经拦过非法域名，但 `settings.json` 可能被手改——这里是拼真实请求的最后一道，
 * 宁可报「地址不合法」也不能让接口变成 SSRF 跳板。放在配置模块里（而不是 `search.ts`），
 * 是因为 `search.ts` 现在要调用 `resolve.ts` 补全番剧条目，再让 `resolve.ts` 反向引用
 * `search.ts` 就成了循环依赖。
 */
export function ensureAllowedBaseUrl(baseUrl: string): string {
	const normalized = normalizeMikanBaseUrl(baseUrl);
	if (!isAllowedMikanBaseUrl(normalized)) {
		const message = '下载源地址不合法，请在设置页把蜜柑地址恢复为默认域名';
		throw new ApiError(Status.Failed, message, message);
	}
	return normalized;
}
