/**
 * 条目页 → 磁力、字幕组与番剧 id。
 *
 * 为什么不在列表阶段就拼磁力：RSS 里根本没有磁力，条目页才有**含 tracker 的完整磁力**。
 * 用户点「复制磁力 / 迅雷下载」时才抓一次页面（限 1MB），结果按 hash 缓存 10 分钟；
 * 抓不到时回落成只含 `xt` 的磁力（依赖 DHT），仍可复制，但要告诉用户「未取到 tracker」。
 *
 * 页面用 `parse5` 建 DOM 后只取三处：`a[href^="magnet:"]`、`a[href="/Home/PublishGroup/<id>"]`
 * （或新版 `p.bangumi-info` 的「字幕组：…」文本）与番剧链接。不解析其它结构，站点改版时
 * 改动面最小；也**不把页面 HTML 返回给前端**。用 DOM 而不是正则扫 HTML：注释、`<script>`、
 * 推荐位里的同名属性/链接都不会被误当成正文，属性顺序、单双/无引号与实体编码由解析器处理。
 */
import { isUndefined } from '@wang-yige/utils';
import { requestTextWithRetry } from '~server/src/integrations/http';
import { ensureAllowedBaseUrl, getMikanConfig } from './config';
import { attributeOf, classTokensOf, parseHtmlDocument, textContentOf, walkElements, type HtmlNode } from './html';
import { isWhitespaceCodePoint, plainText } from './text';

/** 条目页体积上限：实测 26 KB，1MB 已经很宽松 */
export const MIKAN_PAGE_MAX_BYTES = 1024 * 1024;
/** 磁力长度上限：含 10 个 tracker 的实测约 1 KB，4 KB 足够 */
const MAGNET_MAX_LENGTH = 4096;
/** 解析缓存：同一集重复点击不该重复抓页 */
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX = 200;

/** 磁力协议前缀；大小写不敏感比较，后面的 hash 位置固定 */
const MAGNET_PREFIX = 'magnet:?xt=urn:btih:';
const HASH_LENGTH = 40;
const GROUP_LABEL = '字幕组';
/** 特殊字符按码位判断：全角/半角冒号、引号、尖括号、控制字符 */
const CODE_AMPERSAND = 0x26;
const CODE_DOUBLE_QUOTE = 0x22;
const CODE_LESS_THAN = 0x3c;
const CODE_GREATER_THAN = 0x3e;
const CODE_SPACE = 0x20;
const CODE_DEL = 0x7f;
const CODE_ASCII_COLON = 0x3a;
const CODE_FULLWIDTH_COLON = 0xff1a;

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
 *
 * - 磁力：`href` 已由 parse5 解码 HTML 实体（`&amp;tr=` → `&tr=`），再按协议前缀、
 *   40 位 hash、可打印 ASCII 参数与长度上限校验，btih 必须等于 `expectedHash`；
 * - 字幕组：优先老版 `/Home/PublishGroup/<id>` 锚点（有 id 与名字）；没有时退回新版
 *   `p.bangumi-info` 的「字幕组：…」文本（只有名字）。限定 `bangumi-info` 这个信息行，
 *   避免把正文其它位置出现「字幕组：」当成字幕组；文本跳过空白后紧跟半角/全角冒号
 *   （按码位判断）；
 * - 番剧 id：优先 `p.bangumi-title` 里的 `/Home/Bangumi/<id>`，避免侧栏推荐链接抢走；
 *   没有时再退回全页任一 `/Home/Bangumi/<id>` 或 `/RSS/Bangumi?bangumiId=<id>`。
 */
export function parseMikanEpisodePage(html: string, expectedHash: string): Partial<MikanResolvedSource> {
	const document = parseHtmlDocument(html);
	if (!document) {
		return {};
	}
	const expected = expectedHash.toLowerCase();
	let magnet: string | undefined;
	let linkedGroup: MikanPublishGroup | undefined;
	let textGroupName: string | undefined;

	walkElements(document, (element) => {
		if (element.tagName === 'a') {
			const href = attributeOf(element, 'href');
			if (!href) {
				return;
			}
			if (!magnet && isValidMagnet(href) && magnetHashOf(href) === expected) {
				magnet = href;
			}
			if (!linkedGroup) {
				const id = publishGroupIdOfHref(href);
				if (id !== void 0) {
					const name = plainText(textContentOf(element), 60, { decodeEntities: false });
					if (name) {
						linkedGroup = { id, name };
					}
				}
			}
			return;
		}
		if (!textGroupName && element.tagName === 'p' && classTokensOf(element).includes('bangumi-info')) {
			const info = plainText(textContentOf(element), 200, { decodeEntities: false });
			textGroupName = publishGroupNameOfInfoText(info);
		}
	});

	const publishGroup = linkedGroup ?? (textGroupName ? { name: textGroupName } : void 0);
	const bangumiId = findBangumiId(document);
	return {
		...(magnet ? { magnet } : {}),
		...(publishGroup ? { publishGroup } : {}),
		...(bangumiId ? { bangumiId } : {}),
	};
}

/**
 * 磁力链接校验。
 *
 * 只认 `magnet:?xt=urn:btih:<40 位 hex>` 开头，后面只能是 `&` 加可打印 ASCII 参数
 * （tracker 里的中文/空格等本来就该 percent-encode）；控制字符、空白、引号、尖括号与
 * 非 ASCII 一律拒绝。避免把带控制/双向字符的串原样交给前端复制或当链接。
 */
export function isValidMagnet(value: string): boolean {
	if (value.length > MAGNET_MAX_LENGTH) {
		return false;
	}
	if (value.slice(0, MAGNET_PREFIX.length).toLowerCase() !== MAGNET_PREFIX) {
		return false;
	}
	const hash = value.slice(MAGNET_PREFIX.length, MAGNET_PREFIX.length + HASH_LENGTH);
	if (!/^[a-f0-9]{40}$/i.test(hash)) {
		return false;
	}
	const rest = value.slice(MAGNET_PREFIX.length + HASH_LENGTH);
	if (!rest) {
		return true;
	}
	if (rest.charCodeAt(0) !== CODE_AMPERSAND) {
		return false;
	}
	for (let index = 1; index < rest.length; index++) {
		const code = rest.charCodeAt(index);
		if (
			code <= CODE_SPACE ||
			code >= CODE_DEL ||
			code === CODE_DOUBLE_QUOTE ||
			code === CODE_LESS_THAN ||
			code === CODE_GREATER_THAN
		) {
			return false;
		}
	}
	return true;
}

/** 从已校验的磁力里取 btih（小写）；调用前已确认前缀与 40 位 hash */
function magnetHashOf(value: string): string {
	return value.slice(MAGNET_PREFIX.length, MAGNET_PREFIX.length + HASH_LENGTH).toLowerCase();
}

/** `/Home/PublishGroup/<id>` 相对锚点 → id；外站或其它路径不接受 */
function publishGroupIdOfHref(href: string): number | undefined {
	const match = /^\/Home\/PublishGroup\/(\d+)\/?$/.exec(href);
	return match ? positiveId(match[1]) : void 0;
}

/** 新版页面字幕组行：`字幕组：<名字>`；标签与冒号之间允许空白，冒号按码位判断 */
function publishGroupNameOfInfoText(text: string): string | undefined {
	if (!text.startsWith(GROUP_LABEL)) {
		return void 0;
	}
	let index = GROUP_LABEL.length;
	while (index < text.length) {
		const codePoint = text.codePointAt(index)!;
		if (!isWhitespaceCodePoint(codePoint)) {
			break;
		}
		index += codePoint > 0xffff ? 2 : 1;
	}
	const colon = text.codePointAt(index);
	if (colon !== CODE_FULLWIDTH_COLON && colon !== CODE_ASCII_COLON) {
		return void 0;
	}
	const name = plainText(text.slice(index + 1), 60, { decodeEntities: false });
	return name || void 0;
}

/**
 * 番剧 id：优先 `p.bangumi-title` 的标题锚点，避免推荐位/侧栏的外链抢走；
 * 没有再退回全页第一个 `/Home/Bangumi/<id>`，最后退回 `/RSS/Bangumi?bangumiId=<id>`。
 */
function findBangumiId(document: HtmlNode): number | undefined {
	let fromTitle: number | undefined;
	walkElements(document, (element) => {
		if (fromTitle !== void 0 || element.tagName !== 'p') {
			return;
		}
		if (!classTokensOf(element).includes('bangumi-title')) {
			return;
		}
		fromTitle = firstBangumiIdIn(element);
	});
	if (fromTitle !== void 0) {
		return fromTitle;
	}
	return firstBangumiIdIn(document);
}

function firstBangumiIdIn(root: HtmlNode): number | undefined {
	let fromHome: number | undefined;
	let fromRss: number | undefined;
	walkElements(root, (element) => {
		if (fromHome !== void 0 || element.tagName !== 'a') {
			return;
		}
		const href = attributeOf(element, 'href');
		if (!href) {
			return;
		}
		const home = bangumiIdFromHomeHref(href);
		if (home !== void 0) {
			fromHome = home;
			return;
		}
		if (fromRss === void 0) {
			fromRss = bangumiIdFromRssHref(href);
		}
	});
	return fromHome ?? fromRss;
}

function bangumiIdFromHomeHref(href: string): number | undefined {
	const match = /^\/Home\/Bangumi\/(\d+)\/?(?:[?#].*)?$/.exec(href);
	return match ? positiveId(match[1]) : void 0;
}

function bangumiIdFromRssHref(href: string): number | undefined {
	// 只解析站内绝对路径；`//host/...` 是协议相对外链，不能当本站链接
	if (!href.startsWith('/') || href.startsWith('//')) {
		return void 0;
	}
	let url: URL;
	try {
		url = new URL(href, 'https://mikan.invalid');
	} catch {
		return void 0;
	}
	if (url.pathname !== '/RSS/Bangumi' && url.pathname !== '/RSS/Bangumi/') {
		return void 0;
	}
	const raw = url.searchParams.get('bangumiId');
	return raw ? positiveId(raw) : void 0;
}

function positiveId(raw: string | undefined): number | undefined {
	if (!raw || !/^\d+$/.test(raw)) {
		return void 0;
	}
	const value = Number(raw);
	return Number.isSafeInteger(value) && value > 0 ? value : void 0;
}

/** 只用 hash 拼的磁力：没有 tracker，依赖 DHT；UI 要提示「可能影响速度」 */
function fallback(hash: string): MikanResolvedSource {
	return { hash, source: 'hash', magnet: `magnet:?xt=urn:btih:${hash}` };
}

function readCache(key: string, now: number) {
	const entry = cache.get(key);
	if (!entry) {
		return void 0;
	}
	if (entry.expiresAt <= now) {
		cache.delete(key);
		return void 0;
	}
	// 命中的条目移到队尾：Map 的迭代顺序就是淘汰顺序
	cache.delete(key);
	cache.set(key, entry);
	return entry.value;
}

function writeCache(key: string, value: MikanResolvedSource, now: number) {
	if (cache.size >= CACHE_MAX) {
		const oldest = cache.keys().next().value;
		if (!isUndefined(oldest)) {
			cache.delete(oldest);
		}
	}
	cache.set(key, { value, expiresAt: now + CACHE_TTL_MS });
}
