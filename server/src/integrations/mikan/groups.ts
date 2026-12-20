/**
 * 番剧页的字幕组列表与按组 RSS。
 *
 * 为什么需要它：RSS 条目只有标题前缀（`[黒ネズミたち]`），而站点页面展示的是
 * 「番剧-字幕组」关联名（`Kirara Fantasia`）——同一个组的两套命名。按前缀直接分组，
 * 用户会看到站点上找不到的组名（实测：站点的 Kirara Fantasia 组下全是 `[黒ネズミたち]`
 * 发布的条目，因为发布者改过名而关联记录没跟着改）；而且标题前缀是发布者自由写的，
 * 没有统一规范（缺括号、合作组、`EP27 v2` 这类版本文案都不该由我们去猜归属）。
 *
 * 所以归属以**站点的结构化接口**为准：番剧页左侧的字幕组列表给出 `id + 显示名`，
 * 再按 `/RSS/Bangumi?bangumiId=<id>&subgroupid=<组id>` 逐组拉 RSS——接口按站点关联
 * 返回该组条目，每条直接属于该组，与标题怎么写无关。
 *
 * 页面结构（2026-12 实测 `mikanime.tv/Home/Bangumi/<id>`）：
 *
 * ```
 * <a class="subgroup-name subgroup-615" data-anchor="#615">Kirara Fantasia</a>
 * ```
 *
 * HTML 用 `parse5`（HTML5 规范的成熟解析器）取 DOM：属性顺序、实体编码（页面里的
 * 中文常写成 `&#x…;`）、单双引号都由解析器处理，不再自己写正则扫标签。
 * 番剧页约 293 KB；解析失败（劫持页、站点改版）返回空数组，调用方降级成按标题前缀展示。
 */
import { isUndefined } from '@wang-yige/utils';
import { parse, type DefaultTreeAdapterMap } from 'parse5';
import { requestTextWithRetry } from '~server/src/integrations/http';
import type { MikanConfig } from './config';
import { MIKAN_RSS_MAX_BYTES, parseMikanRss, plainText, type MikanItem } from './rss';

/** 番剧页体积上限：实测 293 KB，1MB 留足余量 */
export const MIKAN_BANGUMI_PAGE_MAX_BYTES = 1024 * 1024;

/**
 * 单次搜索最多补全多少个字幕组的 RSS。
 *
 * 站点按组返回的 RSS 同样只给最近 100 条，每个组需要一次请求；常驻番剧可能有
 * 几十个组，全拉会让首屏等太久。按页面顺序取前 N 个（最近的组排在前面），
 * 其余组仍出现在 tab 列表里，其条目退回按标题前缀展示，不丢条目。
 */
export const MIKAN_SUBGROUP_FEED_LIMIT = 16;

/** 组信息与按组 RSS 缓存：同一部番剧反复搜索不该反复抓 */
const CACHE_TTL_MS = 10 * 60 * 1000;
const GROUPS_CACHE_MAX = 100;
const FEED_CACHE_MAX = 200;

export interface MikanSubgroup {
	/** 站点内部的「番剧-字幕组」id（页面锚点），与条目页的 `PublishGroup` id 不是一套 */
	id: string;
	/** 站点显示名（左侧字幕组列表里的文字），UI 直接用这个 */
	name: string;
}

/** 供前端展示的轻量组引用，顺序与站点页面一致 */
export interface MikanGroupRef {
	id: string;
	name: string;
}

interface GroupsCacheEntry {
	expiresAt: number;
	groups: MikanSubgroup[];
}

interface FeedCacheEntry {
	expiresAt: number;
	items: MikanItem[];
}

const groupsCache = new Map<string, GroupsCacheEntry>();
const feedCache = new Map<string, FeedCacheEntry>();

/**
 * 抓番剧页并解析字幕组列表；失败或无组时返回空数组（调用方降级）。
 *
 * 与条目页共用「页面体积上限 + 重试」这套语义，但**不复用其缓存**：
 * 一个按 hash 缓存条目页，一个按番剧 id 缓存组列表，用途不同。
 */
export async function fetchMikanGroups(
	baseUrl: string,
	bangumiId: number,
	config: MikanConfig,
): Promise<MikanSubgroup[]> {
	const key = `${baseUrl}|${bangumiId}`;
	const now = Date.now();
	const hit = readCache(groupsCache, key, now);
	if (hit) {
		return hit.groups;
	}

	try {
		const response = await requestTextWithRetry(`${baseUrl}/Home/Bangumi/${bangumiId}`, {
			timeout: config.timeout,
			proxy: config.proxy,
			maxBytes: MIKAN_BANGUMI_PAGE_MAX_BYTES,
		});
		if (response.status !== 200) {
			return [];
		}
		const groups = parseMikanBangumiPage(response.text);
		if (!groups.length) {
			// 不缓存空结果：可能是临时劫持页或站点改版，下次请求该重新试
			return [];
		}
		writeCache(groupsCache, key, { expiresAt: now + CACHE_TTL_MS, groups }, GROUPS_CACHE_MAX);
		return groups;
	} catch {
		return [];
	}
}

/**
 * 抓某个站点字幕组的专属 RSS（`/RSS/Bangumi?bangumiId=…&subgroupid=…`）。
 *
 * 返回的条目就是站点关联到该组的条目——**归属来自接口参数，不解析标题**：
 * 缺左括号的第 43 集、没有前缀的其它组条目、带 `v2` 的版本都能按组拿到。
 * 失败返回空数组（该组条目仍会从全局番剧 RSS 里出现，只是不带组标注）。
 */
export async function fetchMikanSubgroupFeed(
	baseUrl: string,
	bangumiId: number,
	group: MikanGroupRef,
	config: MikanConfig,
): Promise<MikanItem[]> {
	const key = `${baseUrl}|${bangumiId}|${group.id}`;
	const now = Date.now();
	const hit = readCache(feedCache, key, now);
	if (hit) {
		return hit.items;
	}
	try {
		const url = `${baseUrl}/RSS/Bangumi?bangumiId=${bangumiId}&subgroupid=${encodeURIComponent(group.id)}`;
		const response = await requestTextWithRetry(url, {
			timeout: config.timeout,
			proxy: config.proxy,
			maxBytes: MIKAN_RSS_MAX_BYTES,
		});
		if (response.status !== 200) {
			return [];
		}
		const items = parseMikanRss(response.text);
		if (items.length) {
			writeCache(feedCache, key, { expiresAt: now + CACHE_TTL_MS, items }, FEED_CACHE_MAX);
		}
		return items;
	} catch {
		return [];
	}
}

/** 取出未过期缓存并移到队尾（Map 的插入顺序就是 LRU 顺序） */
function readCache<T extends { expiresAt: number }>(cache: Map<string, T>, key: string, now: number): T | undefined {
	const hit = cache.get(key);
	if (!hit) {
		return void 0;
	}
	if (hit.expiresAt <= now) {
		cache.delete(key);
		return void 0;
	}
	cache.delete(key);
	cache.set(key, hit);
	return hit;
}

function writeCache<T>(cache: Map<string, T>, key: string, value: T, max: number) {
	cache.set(key, value);
	while (cache.size > max) {
		const oldest = cache.keys().next().value;
		if (isUndefined(oldest)) {
			break;
		}
		cache.delete(oldest);
	}
}

/**
 * 从番剧页 HTML 里解析字幕组列表。
 *
 * 只认锚点的 class 里同时有 `subgroup-name` 与 `subgroup-<id>`：侧栏推荐位里也会出现
 * `/Home/Bangumi/<id>` 之类的链接，不能拿它们当组。顺序按 DOM 出现顺序（即左侧列表）。
 * 文本节点已由 parse5 解码 HTML 实体，`plainText` 只做控制字符/双向覆写净化与截断。
 */
export function parseMikanBangumiPage(html: string): MikanSubgroup[] {
	if (!html) {
		return [];
	}
	let document: DefaultTreeAdapterMap['document'];
	try {
		document = parse(html);
	} catch {
		return [];
	}

	const groups: MikanSubgroup[] = [];
	const seen = new Set<string>();
	const visit = (node: DefaultTreeAdapterMap['node']) => {
		if (node.nodeName === 'a') {
			const element = node as DefaultTreeAdapterMap['element'];
			const attrs = new Map(element.attrs.map((attr) => [attr.name, attr.value]));
			const tokens = (attrs.get('class') ?? '').split(/\s+/);
			if (tokens.includes('subgroup-name')) {
				const id = tokens.map(subgroupClassId).find((value): value is string => Boolean(value));
				if (id && !seen.has(id)) {
					const name = plainText(textContent(element), 60);
					if (name) {
						seen.add(id);
						groups.push({ id, name });
					}
				}
			}
		}
		if ('childNodes' in node && Array.isArray(node.childNodes)) {
			for (const child of node.childNodes) {
				visit(child);
			}
		}
	};
	visit(document);
	return groups;
}

/** `subgroup-615` → `615`；其它 class token 不匹配 */
function subgroupClassId(token: string): string | undefined {
	const match = /^subgroup-(\d+)$/.exec(token);
	return match?.[1];
}

function textContent(node: DefaultTreeAdapterMap['node']): string {
	if (node.nodeName === '#text') {
		return (node as DefaultTreeAdapterMap['textNode']).value;
	}
	if ('childNodes' in node && Array.isArray(node.childNodes)) {
		return node.childNodes.map(textContent).join('');
	}
	return '';
}

/** 测试用：清空缓存。同进程里的用例共享模块状态，不清会让上一个用例的结果漏进下一个 */
export function clearMikanGroupsCache() {
	groupsCache.clear();
	feedCache.clear();
}
