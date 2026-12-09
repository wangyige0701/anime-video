/**
 * 条目页 → 磁力与字幕组。
 *
 * 为什么不在列表阶段就拼磁力：RSS 里根本没有磁力，条目页才有**含 tracker 的完整磁力**。
 * 用户点「复制磁力 / 迅雷下载」时才抓一次页面（限 1MB），结果按 hash 缓存 10 分钟；
 * 抓不到时回落成只含 `xt` 的磁力（依赖 DHT），仍可复制，但要告诉用户「未取到 tracker」。
 *
 * 页面只取两处：`a[href^="magnet:"]` 与 `/Home/PublishGroup/<id>`。不解析其它结构，
 * 站点改版时改动面最小；也**不把页面 HTML 返回给前端**。
 */
import { requestTextWithRetry } from '~server/src/integrations/http';
import { ensureAllowedBaseUrl, getMikanConfig } from './config';
import { decodeXmlEntities, plainText } from './rss';

/** 条目页体积上限：实测 26 KB，1MB 已经很宽松 */
export const MIKAN_PAGE_MAX_BYTES = 1024 * 1024;
/** 磁力长度上限：含 10 个 tracker 的实测约 1 KB，4 KB 足够 */
const MAGNET_MAX_LENGTH = 4096;
/** 解析缓存：同一集重复点击不该重复抓页 */
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX = 200;

/**
 * 字幕组。
 *
 * `id` 只在老版页面有（`/Home/PublishGroup/<id>` 链接）；新版页面（2026 起）把字幕组
 * 写成纯文本 `字幕组：生肉/不明字幕`，没有可点的链接。此时只有名字可用，
 * id 缺省——「上次来源」按名字匹配仍然有效。
 */
export interface MikanPublishGroup {
	id?: number;
	name: string;
}

export interface MikanResolvedSource {
	hash: string;
	/** `page` = 从条目页取到（含 tracker）；`hash` = 回落的仅 xt 磁力 */
	source: 'page' | 'hash';
	magnet: string;
	publishGroup?: MikanPublishGroup;
	/**
	 * 番剧 id（`/Home/Bangumi/<id>`）。
	 *
	 * 搜索要用它去拉 `/RSS/Bangumi?bangumiId=`，才能拿到**同一部动画所有字幕组**的条目；
	 * 只靠关键词搜索时，长标题往往只能命中一两个组的命名习惯。
	 */
	bangumiId?: number;
}

interface CacheEntry {
	value: MikanResolvedSource;
	expiresAt: number;
}

/** 键带 baseUrl：切镜像后不能命中旧域名抓到的结果 */
const cache = new Map<string, CacheEntry>();

/** 测试用：清空缓存，避免用例之间互相影响 */
export function clearMikanResolveCache() {
	cache.clear();
}

export async function resolveMikanSource(hash: string): Promise<MikanResolvedSource> {
	const config = await getMikanConfig();
	const baseUrl = ensureAllowedBaseUrl(config.baseUrl);
	const now = Date.now();
	const key = `${baseUrl}|${hash}`;
	const cached = readCache(key, now);
	if (cached) {
		return cached;
	}

	const url = `${baseUrl}/Home/Episode/${hash}`;
	try {
		const response = await requestTextWithRetry(url, {
			timeout: config.timeout,
			proxy: config.proxy,
			maxBytes: MIKAN_PAGE_MAX_BYTES,
			headers: { 'User-Agent': 'anime-video/1.0 (+local)' },
		});
		if (response.status !== 200) {
			// 页面不可用不该让「复制磁力」变成不可用：回落成只含 xt 的磁力
			return fallback(hash);
		}
		const parsed = parseMikanEpisodePage(response.text, hash);
		if (!parsed.magnet) {
			return fallback(hash);
		}
		const resolved: MikanResolvedSource = {
			hash,
			source: 'page',
			magnet: parsed.magnet,
			...(parsed.publishGroup ? { publishGroup: parsed.publishGroup } : {}),
			...(parsed.bangumiId ? { bangumiId: parsed.bangumiId } : {}),
		};
		writeCache(key, resolved, now);
		return resolved;
	} catch {
		// 超时、DNS、代理不通都走这里：回落的磁力仍能复制，不该因为页面抓不到就报错。
		// 配置层面的错误（地址不合法）在进入 try 之前就已经抛了，不会走到这里。
		return fallback(hash);
	}
}

/**
 * 从条目页 HTML 里取磁力、字幕组与番剧 id。
 *
 * `expectedHash` 用来挑「属于这一集」的那条磁力：页面里可能有推荐条目或广告，
 * 取到别的资源的磁力比取不到更糟。btih 不匹配就继续找下一条。
 */
export function parseMikanEpisodePage(html: string, expectedHash: string): Partial<MikanResolvedSource> {
	const magnet = findMagnet(html, expectedHash);
	const publishGroup = findPublishGroup(html);
	const bangumiId = findBangumiId(html);
	return {
		...(magnet ? { magnet } : {}),
		...(publishGroup ? { publishGroup } : {}),
		...(bangumiId ? { bangumiId } : {}),
	};
}

/**
 * 磁力链接的提取。
 *
 * 页面里是 `href="magnet:?xt=…&amp;tr=…"`，**必须先做实体解码**再校验：
 * 不解码时第一个 tracker 之后的所有参数都会被视为非法（表现为「能打开但没有 tracker」）。
 */
function findMagnet(html: string, expectedHash: string) {
	for (const match of html.matchAll(/href\s*=\s*(["'])(magnet:[^"']+)\1/gi)) {
		const decoded = decodeXmlEntities(match[2]!);
		if (!isValidMagnet(decoded) || decoded.length > MAGNET_MAX_LENGTH) {
			continue;
		}
		const btih = decoded.match(/^magnet:\?xt=urn:btih:([a-f0-9]{40})/i)?.[1];
		if (btih && btih.toLowerCase() === expectedHash.toLowerCase()) {
			return decoded;
		}
	}
	return undefined;
}

/** 只认 `magnet:?xt=urn:btih:<40 hex>` 开头，后面可以带 `&tr=` 等参数 */
export function isValidMagnet(value: string): boolean {
	return /^magnet:\?xt=urn:btih:[a-f0-9]{40}(&[^\s"'<>]*)?$/i.test(value);
}

/**
 * 字幕组。
 *
 * 两种页面结构都要认：
 * - 老版：`<a href="/Home/PublishGroup/338">NC-Raws</a>`，能同时拿到 id 与名字；
 * - 新版（2026 起，见夹具 `mikan-episode-real.html`）：`<p class="bangumi-info">字幕组：生肉/不明字幕</p>`，
 *   只是一段纯文本，且中文被写成数字实体（`&#x751F;…`），必须先解码再净化。
 *
 * id 比标题里的 `[组名]` 稳定，是「上次来源」记录要存的值；名称只用于显示，截到 60 字。
 */
function findPublishGroup(html: string): MikanPublishGroup | undefined {
	const linked = html.match(/href\s*=\s*(["'])\/Home\/PublishGroup\/(\d+)\1[^>]*>([^<]*)</i);
	if (linked) {
		const id = Number(linked[2]);
		const name = plainText(linked[3]!, 60);
		if (name && Number.isInteger(id) && id > 0) {
			return { id, name };
		}
	}
	// 新版页面：字幕组只出现在 bangumi-info 行里，取到 `<` 之前的一段
	const plain = html.match(/字幕组\s*[：:]\s*([^<]{1,80})/);
	const name = plain ? plainText(plain[1]!, 60) : '';
	return name ? { name } : undefined;
}

/**
 * 番剧 id。
 *
 * 页面上有两处：`<a href="/Home/Bangumi/4058#202">` 与 `<a href="/RSS/Bangumi?bangumiId=4058&…">`。
 * 任一处能取到即可——搜索靠它去拉该番剧的全部字幕组条目。
 */
function findBangumiId(html: string): number | undefined {
	const match = html.match(/\/Home\/Bangumi\/(\d+)/) ?? html.match(/bangumiId=(\d+)/i);
	const id = match ? Number(match[1]) : 0;
	return Number.isInteger(id) && id > 0 ? id : undefined;
}

/** 只用 hash 拼的磁力：没有 tracker，依赖 DHT；UI 要提示「可能影响速度」 */
function fallback(hash: string): MikanResolvedSource {
	return { hash, source: 'hash', magnet: `magnet:?xt=urn:btih:${hash}` };
}

function readCache(key: string, now: number) {
	const entry = cache.get(key);
	if (!entry) {
		return undefined;
	}
	if (entry.expiresAt <= now) {
		cache.delete(key);
		return undefined;
	}
	// 命中的条目移到队尾：Map 的迭代顺序就是淘汰顺序
	cache.delete(key);
	cache.set(key, entry);
	return entry.value;
}

function writeCache(key: string, value: MikanResolvedSource, now: number) {
	if (cache.size >= CACHE_MAX) {
		const oldest = cache.keys().next().value;
		if (oldest !== undefined) {
			cache.delete(oldest);
		}
	}
	cache.set(key, { value, expiresAt: now + CACHE_TTL_MS });
}
