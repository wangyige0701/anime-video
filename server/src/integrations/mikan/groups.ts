/**
 * 番剧页的字幕组列表。
 *
 * 为什么需要它：RSS 条目只有标题前缀（`[黒ネズミたち]`），而站点页面展示的是
 * 「番剧-字幕组」关联名（`Kirara Fantasia`）——同一个组的两套命名。按前缀直接分组，
 * 用户会看到站点上找不到的组名（实测：站点的 Kirara Fantasia 组下全是 `[黒ネズミたち]`
 * 发布的条目，因为发布者改过名而关联记录没跟着改）。
 *
 * 页面结构（2026-12 实测 `mikanime.tv/Home/Bangumi/<id>`）：
 *
 * ```
 * <a class="subgroup-name subgroup-615" data-anchor="#615">Kirara Fantasia</a>   // 左侧字幕组列表
 * <div class="subgroup-text" id="615">                                          // 该组的条目区块
 *   <a class="magnet-link-wrap" href="/Home/Episode/<hash>">[黒ネズミたち] …</a>
 * ```
 *
 * 每个组的区块只渲染最新若干条（「显示更多」由前端异步加载），但**一个组的前缀**
 * 出现一条就能确定，够用来把 RSS 条目映射回站点组名。
 *
 * 番剧页约 293 KB，携带推荐位与移动版重复结构；解析失败（劫持页、站点改版）返回空数组，
 * 调用方降级成「按标题前缀分组」，不会让整个搜索失败。
 */
import { isUndefined } from '@wang-yige/utils';
import { requestTextWithRetry } from '~server/src/integrations/http';
import type { MikanConfig } from './config';
import { decodeXmlEntities, groupPrefixOf, plainText } from './rss';

/** 番剧页体积上限：实测 293 KB，1MB 留足余量 */
export const MIKAN_BANGUMI_PAGE_MAX_BYTES = 1024 * 1024;

/** 组信息缓存：同一部番剧反复搜索不该反复抓页面 */
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX = 100;

export interface MikanSubgroup {
	/** 站点内部的「番剧-字幕组」id（页面锚点），与条目页的 `PublishGroup` id 不是一套 */
	id: string;
	/** 站点显示名（左侧字幕组列表里的文字），UI 直接用这个 */
	name: string;
	/** 该组条目的标题前缀；空串表示无前缀（生肉/不明字幕），用来映射 RSS 条目 */
	prefixes: string[];
}

/** 供前端展示的轻量组引用（不含前缀），顺序与站点页面一致 */
export interface MikanGroupRef {
	id: string;
	name: string;
}

interface CacheEntry {
	expiresAt: number;
	groups: MikanSubgroup[];
}

const cache = new Map<string, CacheEntry>();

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
	const hit = cache.get(key);
	if (hit && hit.expiresAt > now) {
		// 命中后移到队尾：Map 的插入顺序就是 LRU 顺序
		cache.delete(key);
		cache.set(key, hit);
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
		writeCache(key, groups, now);
		return groups;
	} catch {
		return [];
	}
}

/**
 * 从番剧页 HTML 里解析字幕组列表与各组前缀。
 *
 * 只认「左侧字幕组列表」里的 `<a class="subgroup-name subgroup-<id>">`：侧栏推荐位里
 * 也会出现 `/Home/Bangumi/<id>` 之类的链接，不能拿它们当组。
 */
export function parseMikanBangumiPage(html: string): MikanSubgroup[] {
	const order = new Map<string, number>();
	const names = new Map<string, string>();
	for (const match of html.matchAll(GROUP_ANCHOR)) {
		const id = match[1]!;
		const name = plainText(match[2] ?? '', 60);
		if (!name || names.has(id)) {
			continue;
		}
		order.set(id, order.size);
		names.set(id, name);
	}
	if (!names.size) {
		return [];
	}

	const blocks = [...html.matchAll(BLOCK_START)].map((match) => ({
		id: match[1]!,
		start: match.index ?? 0,
	}));

	const groups: MikanSubgroup[] = [];
	for (const [index, block] of blocks.entries()) {
		const name = names.get(block.id);
		if (!name) {
			// 区块在、列表里没有：不是字幕组（或页面结构变了），跳过
			continue;
		}
		const end = blocks[index + 1]?.start ?? html.length;
		groups.push({
			id: block.id,
			name,
			prefixes: prefixesIn(html.slice(block.start, end)),
		});
	}

	// 顺序以左侧列表为准：站点怎么排，tab 就怎么排
	return groups.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
}

/** 区块内出现过的标题前缀；空串代表「没有前缀」（生肉/不明字幕这类） */
function prefixesIn(segment: string): string[] {
	const prefixes = new Set<string>();
	for (const match of segment.matchAll(ITEM_TITLE)) {
		// 页面里的标题是 HTML 实体编码（`&#x4E71;…`），先解码再取前缀
		prefixes.add(groupPrefixOf(decodeXmlEntities(match[1] ?? '')));
	}
	return [...prefixes];
}

function writeCache(key: string, groups: MikanSubgroup[], now: number) {
	cache.set(key, { expiresAt: now + CACHE_TTL_MS, groups });
	while (cache.size > CACHE_MAX) {
		const oldest = cache.keys().next().value;
		if (isUndefined(oldest)) {
			break;
		}
		cache.delete(oldest);
	}
}

/** 测试用：清空缓存。同进程里的用例共享模块状态，不清会让上一个用例的组名漏进下一个 */
export function clearMikanGroupsCache() {
	cache.clear();
}

/** 只匹配左侧字幕组列表的锚点，容错属性顺序（`class` 不一定在第一位） */
const GROUP_ANCHOR = /<a[^>]+class="subgroup-name subgroup-(\d+)"[^>]*>([^<]*)<\/a>/g;
/** 每个组的条目区块起点；区块之间即该组的全部条目 */
const BLOCK_START = /<div class="subgroup-text" id="(\d+)"/g;
/** 条目行：标题链接固定带 `magnet-link-wrap` 与条目页地址 */
const ITEM_TITLE = /<a[^>]+class="magnet-link-wrap"[^>]*href="\/Home\/Episode\/[0-9a-f]{40}"[^>]*>([^<]*)<\/a>/g;
