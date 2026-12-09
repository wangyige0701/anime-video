import { isUndefined } from '@wang-yige/utils';
import type { SourceItem } from '@/api/source';

/**
 * 搜索结果的展示层整理（纯函数，便于单测）。
 *
 * 服务端按时间顺序给最近 100 条；抽屉里要的是「按字幕组分堆，新的在上面」——
 * 用户找的是「我追的那个组的最新一集」，不是「整站最新的 100 条」。
 */
export const UNGROUPED_LABEL = '未标注字幕组';

export interface SourceGroup {
	/** 稳定 key：字幕组名，未标注时用固定串 */
	key: string;
	name: string;
	items: SourceItem[];
}

export function groupKeyOf(item: SourceItem) {
	// 站点组名优先：它能和番剧页的字幕组列表对上（发布者改名前缀时两者会不同）
	return item.subgroupName?.trim() || item.groupName?.trim() || UNGROUPED_LABEL;
}

/**
 * 分组并排序。
 *
 * 顺序优先跟随**站点的字幕组列表**（`siteOrder`，服务端从番剧页读来的顺序）——
 * 用户在蜜柑页面上看到什么顺序，抽屉里就是什么顺序。不在该列表里的组（合作发布、
 * 映射失败）排在后面，按条目数降序、同数量按名称排；「未标注字幕组」永远最后——
 * 它是兜底桶，不是真的字幕组。
 *
 * 组内按集号降序（最新一集在最上面），没有集号时按发布时间降序。
 */
export function groupSourceItems(items: readonly SourceItem[], siteOrder: readonly string[] = []): SourceGroup[] {
	const groups = new Map<string, SourceGroup>();
	for (const item of items) {
		const key = groupKeyOf(item);
		const group = groups.get(key) ?? { key, name: key, items: [] };
		group.items.push(item);
		groups.set(key, group);
	}
	const list = [...groups.values()];
	for (const group of list) {
		group.items.sort(compareItems);
	}
	const rank = new Map(siteOrder.map((name, index) => [name, index]));
	return list.sort((a, b) => compareGroups(a, b, rank));
}

/** 站点顺序优先，其次条目数降序，「未标注字幕组」垫底 */
function compareGroups(a: SourceGroup, b: SourceGroup, rank: Map<string, number>) {
	const rankA = rank.get(a.key);
	const rankB = rank.get(b.key);
	if (!isUndefined(rankA) || !isUndefined(rankB)) {
		return (rankA ?? Number.MAX_SAFE_INTEGER) - (rankB ?? Number.MAX_SAFE_INTEGER);
	}
	const ungroupedA = a.key === UNGROUPED_LABEL ? 1 : 0;
	const ungroupedB = b.key === UNGROUPED_LABEL ? 1 : 0;
	if (ungroupedA !== ungroupedB) {
		return ungroupedA - ungroupedB;
	}
	return b.items.length - a.items.length || a.name.localeCompare(b.name, 'zh-CN');
}

/**
 * 把「上次用过的字幕组」提到最前。
 *
 * 用户通常追同一个组（同一部动画的不同季尤其如此），这个组就该是默认选中的那个；
 * 但**只调顺序、不做过滤**——其它组仍以 tab 形式并列可选，谁都不隐藏。
 * 记忆里那个组这次没发资源时，顺序保持原样（不硬塞一个空 tab）。
 */
export function orderGroupsByPreferred(groups: readonly SourceGroup[], preferredKey?: string): SourceGroup[] {
	const key = preferredKey?.trim();
	if (!key) {
		return [...groups];
	}
	const preferred = groups.find((group) => group.key === key);
	if (!preferred) {
		return [...groups];
	}
	return [preferred, ...groups.filter((group) => group.key !== key)];
}

function compareItems(a: SourceItem, b: SourceItem) {
	const episodeA = a.episodeNumber ?? -1;
	const episodeB = b.episodeNumber ?? -1;
	if (episodeA !== episodeB) {
		return episodeB - episodeA;
	}
	return timestampOf(b) - timestampOf(a);
}

function timestampOf(item: SourceItem) {
	if (!item.publishedAt) {
		return 0;
	}
	const time = Date.parse(item.publishedAt);
	return Number.isNaN(time) ? 0 : time;
}

/**
 * 资源体积。
 *
 * 合集条目给的是总大小，所以 UI 上必须带「约」；这里只负责选单位，
 * 不要复用磁盘容量的 `formatBytes()`（那个固定按 GB 显示，657 MB 会变成 0.6 GB）。
 */
export function formatSourceSize(bytes?: number) {
	if (!bytes || bytes <= 0) {
		return '';
	}
	if (bytes >= 1024 ** 3) {
		return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
	}
	if (bytes >= 1024 ** 2) {
		return `${Math.round(bytes / 1024 ** 2)} MB`;
	}
	return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** 发布时间：`MM-DD HH:mm`，跨年时补年份；无法解析时给空串 */
export function formatSourceTime(iso?: string) {
	if (!iso) {
		return '';
	}
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) {
		return '';
	}
	const pad = (value: number) => String(value).padStart(2, '0');
	const monthDay = `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
	const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
	return date.getFullYear() === new Date().getFullYear()
		? `${monthDay} ${time}`
		: `${date.getFullYear()}-${monthDay}`;
}

/** 集号文案：`EP 08`；没有集号时给「合集/其它」，不要显示 EP NaN */
export function formatEpisodeLabel(item: SourceItem) {
	return isUndefined(item.episodeNumber) ? '合集 / 其它' : `EP ${String(item.episodeNumber).padStart(2, '0')}`;
}
