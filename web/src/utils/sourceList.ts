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
	return item.groupName?.trim() || UNGROUPED_LABEL;
}

/**
 * 分组并排序。
 *
 * 组按条目数降序（常见组的条目多，说明这部动画主要看它），同数量按名称排；
 * 组内按集号降序（最新一集在最上面），没有集号时按发布时间降序，两者都没有的排最后。
 */
export function groupSourceItems(items: readonly SourceItem[]): SourceGroup[] {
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
	return list.sort(compareGroups);
}

/** 条目多的组在前；「未标注字幕组」永远排最后——它是兜底桶，不是真的字幕组 */
function compareGroups(a: SourceGroup, b: SourceGroup) {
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
	return item.episodeNumber === undefined ? '合集 / 其它' : `EP ${String(item.episodeNumber).padStart(2, '0')}`;
}
