/**
 * 蜜柑资源搜索。
 *
 * 关键词搜索（`/RSS/Search?searchstr=`）只按标题匹配，且单次最多返回 100 条、没有分页。
 * 实测：用整条季标题去搜，只有命名习惯与标题完全一致的组能命中（一部动画常常只剩 1~2 个组，
 * 用户看到的是「为什么只有一个字幕组」）；改用番剧维度（`/RSS/Bangumi?bangumiId=`）才能拿到
 * 同一部动画**所有字幕组**的条目。
 *
 * 因此一次搜索的路径是：
 * 1. `/RSS/Search?searchstr=<关键词>` —— 关键词命中，顺带确定「搜的是哪部」；
 * 2. 取首条的条目页（`resolve.ts`，结果按 hash 缓存 10 分钟，之后点磁力直接命中）；
 * 3. `/RSS/Bangumi?bangumiId=<id>` —— 该番剧的全部条目，与 1 合并去重；
 * 4. `/Home/Bangumi/<id>` —— 站点字幕组列表（`groups.ts`，`parse5` 解析锚点）；
 * 5. 逐组 `/RSS/Bangumi?bangumiId=<id>&subgroupid=<组id>` —— 按站点结构化分组拿条目，
 *    直接把 `subgroupId` / `subgroupName` 标在条目上（不靠标题前缀猜归属）。
 *
 * 3 与 4 并行，5 在拿到组列表后按设置并发拉取（上限 16 组、10 分钟缓存）。
 * 任何一步失败都**降级**（少了按组归属就只保留全局番剧条目，不回退标题前缀猜组），
 * 不会让抽屉打不开。磁力仍然只在用户点「复制磁力 / 迅雷下载」时才解析。
 */
import { isUndefined } from '@wang-yige/utils';
import { Status } from '~shared/http-status';
import { mikanHostOf } from '~shared/download-defaults';
import { ApiError } from '~server/src/error';
import { requestTextWithRetry } from '~server/src/integrations/http';
import { mapWithConcurrency } from '~server/src/utils/concurrency';
import { ensureAllowedBaseUrl, getMikanConfig, type MikanConfig } from './config';
import { MIKAN_SUBGROUP_FEED_LIMIT, fetchMikanGroups, fetchMikanSubgroupFeed, type MikanSubgroup } from './groups';
import { MIKAN_RSS_MAX_BYTES, parseMikanRss, type MikanItem } from './rss';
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
	/** 固定 `true`：站点搜索/按组 RSS 单次最多 100 条、没有分页，前端据此提示 */
	limited: boolean;
	/** 补全用的番剧 id；取不到时不返回，UI 就不要声称「已覆盖全部字幕组」 */
	bangumiId?: number;
	/** 站点字幕组列表（id + 显示名），顺序与番剧页一致；取不到时缺省 */
	groups?: MikanSubgroup[];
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
 * 用番剧 RSS 补全其它字幕组，并按站点字幕组归属条目。
 *
 * 番剧 id 只能从条目页拿（RSS 里没有），所以先解析首条；这一步同时也是「点第一条磁力」
 * 会发的那次请求，命中缓存后不会重复出网。番剧 RSS 与番剧页并行请求；再按番剧页给出的
 * 字幕组逐个拉该组的专属 RSS（`/RSS/Bangumi?bangumiId=…&subgroupid=…`）。
 * **归属只认按组 RSS 这个结构化来源**：标题前缀是发布者自由写的（改名、缺括号、
 * `EP27 v2` 之类都没有统一规范），不拿它反推站点组。
 *
 * 任何一步失败都只降级：按组 RSS 拿不到时，全局番剧 RSS 的条目仍然保留，只是不带
 * 组标注（前端退回按标题前缀展示），不会让搜索失败。
 */
async function expandByBangumi(
	keywordItems: MikanItem[],
	baseUrl: string,
	config: MikanConfig,
): Promise<{ items: MikanItem[]; bangumiId?: number; groups?: MikanSubgroup[] }> {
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
	const subgroupFeeds = subgroups.length
		? await fetchSubgroupFeeds(baseUrl, bangumiId, subgroups.slice(0, MIKAN_SUBGROUP_FEED_LIMIT), config)
		: { items: [], tags: new Map<string, SubgroupTag | null>() };
	if (!bangumiItems.length && !subgroupFeeds.items.length) {
		// 番剧维度一条也拿不到（番剧 RSS 失败、按组 RSS 也没返回）：条目还是关键词那一批，
		// `scopes` 只能退成 `keyword`
		return { items: keywordItems };
	}
	const items = mergeItems(keywordItems, bangumiItems, subgroupFeeds.items).map((item) => {
		const tag = subgroupFeeds.tags.get(item.hash);
		return tag ? { ...item, ...tag } : item;
	});
	return {
		items,
		bangumiId,
		...(subgroups.length ? { groups: subgroups.map((group) => ({ id: group.id, name: group.name })) } : {}),
	};
}

/** 番剧 RSS：站点该番剧下的条目（各字幕组的合集，实测可达 400+ 条；没有组归属字段） */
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

interface SubgroupTag {
	subgroupId: string;
	subgroupName: string;
}

/**
 * 按站点字幕组逐个拉 RSS，并把返回条目登记到该组名下。
 *
 * 并发上限用蜜柑设置里的 `concurrency`（默认 2）；每组请求各自失败即返回空列表，
 * 不影响其它组。同一个 hash 被两个不同的组同时返回时视为归属冲突，`tags` 记 `null`，
 * 宁可不标注也不猜。
 */
async function fetchSubgroupFeeds(
	baseUrl: string,
	bangumiId: number,
	subgroups: MikanSubgroup[],
	config: MikanConfig,
): Promise<{ items: MikanItem[]; tags: Map<string, SubgroupTag | null> }> {
	const perGroup = await mapWithConcurrency(subgroups, config.concurrency, async (group) => ({
		group,
		items: await fetchMikanSubgroupFeed(baseUrl, bangumiId, group, config),
	}));
	const items: MikanItem[] = [];
	const tags = new Map<string, SubgroupTag | null>();
	for (const { group, items: groupItems } of perGroup) {
		const tag: SubgroupTag = { subgroupId: group.id, subgroupName: group.name };
		for (const item of groupItems) {
			items.push(item);
			const existing = tags.get(item.hash);
			if (isUndefined(existing)) {
				tags.set(item.hash, tag);
			} else if (existing && existing.subgroupId !== tag.subgroupId) {
				tags.set(item.hash, null);
			}
		}
	}
	return { items, tags };
}

/** 合并去重：关键词命中的排前面（更贴近用户输入），同 hash 只留一条 */
function mergeItems(...lists: MikanItem[][]): MikanItem[] {
	const merged = new Map<string, MikanItem>();
	for (const list of lists) {
		for (const item of list) {
			if (!merged.has(item.hash)) {
				merged.set(item.hash, item);
			}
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
