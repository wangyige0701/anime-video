/**
 * 蜜柑资源搜索。
 *
 * 一次搜索只发 **1 个 RSS 请求**，不带 cookie、不预解析磁力：磁力要等用户点「复制磁力」
 * 或「迅雷下载」时才从条目页取（见 `resolve.ts`）。这样抽屉首屏只有一次出网请求。
 *
 * 关键词路径用 `/RSS/Search?searchstr=`；站点单次最多返回 100 条，没有分页参数，
 * 换页只能换关键词——UI 要如实提示「只显示最近 100 条」。
 */
import { Status } from '~shared/http-status';
import { isAllowedMikanBaseUrl, mikanHostOf, normalizeMikanBaseUrl } from '~shared/download-defaults';
import { ApiError } from '~server/src/error';
import { requestTextWithRetry } from '~server/src/integrations/http';
import { getMikanConfig } from './config';
import { MIKAN_RSS_MAX_BYTES, parseMikanRss, type MikanItem } from './rss';

/** 站点单次返回上限，用于 UI 提示；不是我们可以改的参数 */
export const MIKAN_RESULT_LIMIT = 100;

export interface MikanSearchResult {
	provider: 'mikan';
	/** 本次实际使用的基址（可能是默认值或用户切换过的镜像） */
	baseUrl: string;
	host: string;
	keyword: string;
	items: MikanItem[];
	/** 固定 `true`：站点只给最近 100 条，前端据此提示 */
	limited: boolean;
}

/**
 * 基址兜底校验。
 *
 * 设置接口已经拦过非法域名，但 `settings.json` 可能被手改——这里是拼真实请求的最后一道，
 * 宁可报「地址不合法」也不能让接口变成 SSRF 跳板。
 */
export function ensureAllowedBaseUrl(baseUrl: string): string {
	const normalized = normalizeMikanBaseUrl(baseUrl);
	if (!isAllowedMikanBaseUrl(normalized)) {
		const message = '下载源地址不合法，请在设置页把蜜柑地址恢复为默认域名';
		throw new ApiError(Status.Failed, message, message);
	}
	return normalized;
}

export async function searchMikan(keyword: string): Promise<MikanSearchResult> {
	const config = await getMikanConfig();
	const baseUrl = ensureAllowedBaseUrl(config.baseUrl);
	const query = keyword.trim();
	const url = `${baseUrl}/RSS/Search?searchstr=${encodeURIComponent(query)}`;

	const response = await requestTextWithRetry(url, {
		timeout: config.timeout,
		proxy: config.proxy,
		maxBytes: MIKAN_RSS_MAX_BYTES,
		headers: { 'User-Agent': 'anime-video/1.0 (+local)' },
	});

	if (response.status !== 200) {
		throw upstreamError(response.status, mikanHostOf(baseUrl));
	}
	// 200 但内容不是 RSS：运营商劫持、登录页、站点改版都会走到这里，
	// 与其返回空列表让人以为「没有资源」，不如明确说是上游内容异常
	if (!/<rss[\s>]/i.test(response.text.slice(0, 1024))) {
		const message = `${mikanHostOf(baseUrl)} 返回的内容不是 RSS，可能被网络中间层改写了`;
		throw new ApiError(Status.BadGateway, message, message);
	}

	return {
		provider: 'mikan',
		baseUrl,
		host: mikanHostOf(baseUrl),
		keyword: query,
		items: parseMikanRss(response.text),
		limited: true,
	};
}

/**
 * 上游状态码 → 可操作的原因。
 *
 * 不区分「换域名」与「配代理」的具体组合：两者都能解决，文案里一起给，用户自己判断。
 */
function upstreamError(status: number, host: string) {
	const hint = '可切换蜜柑域名，或在设置页为下载源单独配置代理';
	if (status === 404) {
		return new ApiError(
			Status.BadGateway,
			`${host} 的搜索路径不可用（HTTP 404），站点可能已改版`,
			`${host} 的搜索路径不可用（HTTP 404），站点可能已改版`,
		);
	}
	if (status === 429) {
		return new ApiError(
			Status.TooManyRequests,
			`${host} 限流（HTTP 429），请稍后再试`,
			`${host} 限流（HTTP 429），请稍后再试`,
		);
	}
	return new ApiError(
		Status.BadGateway,
		`${host} 返回异常状态（HTTP ${status}），${hint}`,
		`${host} 返回异常状态（HTTP ${status}），${hint}`,
	);
}
