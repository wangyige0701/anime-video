/**
 * 蜜柑资源搜索。
 *
 * 关键词搜索（`/RSS/Search?searchstr=`）只按标题匹配，且站点单次最多返回 100 条、没有分页。
 * 实测：用整条季标题去搜，只有命名习惯与标题完全一致的组能命中（一部动画常常只剩 1~2 个组，
 * 用户看到的是「为什么只有一个字幕组」）；改用番剧维度（`/RSS/Bangumi?bangumiId=`）才能拿到
 * 同一部动画**所有字幕组**的条目。
 *
 * 因此一次搜索的最优路径是四个请求：
 * 1. `/RSS/Search?searchstr=<关键词>` —— 关键词命中，顺带确定「搜的是哪部」；
 * 2. 取首条的条目页（`resolve.ts`，结果按 hash 缓存 10 分钟，之后点磁力直接命中）；
 * 3. `/RSS/Bangumi?bangumiId=<id>` —— 该番剧的全部字幕组条目，与 1 合并去重；
 * 4. `/Home/Bangumi/<id>` —— 站点字幕组列表（`groups.ts`），把条目映射回**站点的组名**。
 *
 * 3 与 4 并行；任何一步失败都**降级**（少了组名映射就按标题前缀分组），不会让抽屉打不开。
 * 磁力仍然只在用户点「复制磁力 / 迅雷下载」时才解析。
 */
import { Status } from '~shared/http-status';
import { mikanHostOf } from '~shared/download-defaults';
import { ApiError } from '~server/src/error';
import { requestTextWithRetry } from '~server/src/integrations/http';
import { ensureAllowedBaseUrl, getMikanConfig, type MikanConfig } from './config';
import { fetchMikanGroups, type MikanGroupRef, type MikanSubgroup } from './groups';
import { MIKAN_RSS_MAX_BYTES, groupPrefixOf, parseMikanRss, type MikanItem } from './rss';
import { resolveMikanSource } from './resolve';

/** 站点单次返回上限，用于 UI 提示；不是我们可以改的参数 */
export const MIKAN_RESULT_LIMIT = 100;

/** 结果的覆盖范围：`keyword` = 关键词命中；`bangumi` = 该番剧全部条目（含其它字幕组） */
export type MikanScope = 'keyword' | 'bangumi';

export interface MikanSearchResult {
	provider: 'mikan';
	/** 本次实际使用的基址（可能是默认值或用户切换过的镜像） */
	baseUrl: string;
	host: string;
	keyword: string;
	items: MikanItem[];
	/** 固定 `true`：站点只给最近 100 条，前端据此提示 */
	limited: boolean;
	/** 补全用的番剧 id；取不到时不返回，UI 就不要声称「已覆盖全部字幕组」 */
	bangumiId?: number;
	/** 站点字幕组列表（id + 显示名），顺序与番剧页一致；取不到时缺省 */
	groups?: MikanGroupRef[];
	scopes: MikanScope[];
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

	const keywordItems = parseMikanRss(response.text);
	const expanded = await expandByBangumi(keywordItems, baseUrl, config);
	return {
		provider: 'mikan',
		baseUrl,
		host: mikanHostOf(baseUrl),
		keyword: query,
		items: expanded.items,
		limited: true,
		scopes: expanded.bangumiId ? ['keyword', 'bangumi'] : ['keyword'],
		...(expanded.bangumiId ? { bangumiId: expanded.bangumiId } : {}),
		...(expanded.groups?.length ? { groups: expanded.groups } : {}),
	};
}

/**
 * 用番剧 RSS 补全其它字幕组，并把条目映射回站点的字幕组名。
 *
 * 番剧 id 只能从条目页拿（RSS 里没有），所以先解析首条；这一步同时也是「点第一条磁力」
 * 会发的那次请求，命中缓存后不会重复出网。番剧 RSS 与番剧页并行请求，任何一边失败
 * 都只降级（少了组名映射就按标题前缀分组），不影响关键词命中。
 */
async function expandByBangumi(
	keywordItems: MikanItem[],
	baseUrl: string,
	config: MikanConfig,
): Promise<{ items: MikanItem[]; bangumiId?: number; groups?: MikanGroupRef[] }> {
	const first = keywordItems[0];
	if (!first) {
		return { items: keywordItems };
	}
	const resolved = await resolveMikanSource(first.hash).catch(() => void 0);
	const bangumiId = resolved?.bangumiId;
	if (!bangumiId) {
		return { items: keywordItems };
	}
	const [bangumiItems, subgroups] = await Promise.all([
		fetchBangumiFeed(baseUrl, bangumiId, config),
		fetchMikanGroups(baseUrl, bangumiId, config),
	]);
	if (!bangumiItems.length) {
		// 番剧 RSS 拿不到时不能声称「已按番剧补全」：条目还是关键词那一批，
		// 组名映射也没应用上，`scopes` 只能退成 `keyword`
		return { items: keywordItems };
	}
	const items = applyGroups(mergeItems(keywordItems, bangumiItems), subgroups);
	return {
		items,
		bangumiId,
		...(subgroups.length ? { groups: subgroups.map((group) => ({ id: group.id, name: group.name })) } : {}),
	};
}

/** 番剧 RSS：站点该番剧下的全部条目（各字幕组的合集） */
async function fetchBangumiFeed(baseUrl: string, bangumiId: number, config: MikanConfig): Promise<MikanItem[]> {
	try {
		const response = await requestTextWithRetry(`${baseUrl}/RSS/Bangumi?bangumiId=${bangumiId}`, {
			timeout: config.timeout,
			proxy: config.proxy,
			maxBytes: MIKAN_RSS_MAX_BYTES,
		});
		return response.status === 200 ? parseMikanRss(response.text) : [];
	} catch {
		// 换域名、代理不通、超时都只影响「多几个字幕组」，不该让整个搜索失败
		return [];
	}
}

/**
 * 把每个条目映射到站点的字幕组。
 *
 * 映射键是**标题前缀**：番剧页里每个组的区块中出现过哪些前缀，就说明这个组在用它。
 * 空串是合法的键——「生肉/不明字幕」组发的条目本来就没有前缀。
 *
 * **一个前缀只认声明它的唯一一个组**：同名前缀被多个组声明时无法判断归属
 * （典型是空串——任何组的标题格式解析不出来时都会落到这个桶），此时宁可不猜：
 * 条目不加组名字段，前端退回按标题前缀分组。之前是「先出现的组赢」，
 * 结果一个组把别人的条目全吞了，另外几个组直接没有条目、tab 消失。
 */
function applyGroups(items: MikanItem[], subgroups: MikanSubgroup[]): MikanItem[] {
	if (!subgroups.length) {
		return items;
	}
	const claims = new Map<string, MikanGroupRef[]>();
	for (const group of subgroups) {
		const ref: MikanGroupRef = { id: group.id, name: group.name };
		// 一个组声明同一个前缀两次不该算两票
		for (const prefix of new Set(group.prefixes.map(prefixKey))) {
			const list = claims.get(prefix) ?? [];
			list.push(ref);
			claims.set(prefix, list);
		}
	}
	const byPrefix = new Map<string, MikanGroupRef>();
	for (const [key, list] of claims) {
		if (list.length === 1) {
			byPrefix.set(key, list[0]!);
		}
	}
	if (!byPrefix.size) {
		return items;
	}
	return items.map((item) => {
		const group = byPrefix.get(prefixKey(groupPrefixOf(item.title)));
		return group ? { ...item, subgroupId: group.id, subgroupName: group.name } : item;
	});
}

/** 前缀比较不分大小写：英文组名在标题里常被写成不同的大小写 */
function prefixKey(prefix: string) {
	return prefix.toLowerCase();
}

/** 合并去重：关键词命中的排前面（更贴近用户输入），同 hash 只留一条 */
function mergeItems(primary: MikanItem[], extra: MikanItem[]): MikanItem[] {
	const merged = new Map<string, MikanItem>();
	for (const item of [...primary, ...extra]) {
		if (!merged.has(item.hash)) {
			merged.set(item.hash, item);
		}
	}
	return [...merged.values()];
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
