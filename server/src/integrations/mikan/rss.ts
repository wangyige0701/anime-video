/**
 * 蜜柑 RSS 列表的解析。
 *
 * 只用 `fast-xml-parser`（纯 JS）而不是正则拆 XML：`<torrent xmlns=…>`、CDATA、`&amp;`
 * 这三种情况正则都会出错。必须关闭实体展开（`processEntities: false`）：这份 XML 来自
 * 外部，不展开就没有 XXE 与实体炸弹的入口；代价是 `&amp;` 之类会原样留下，由本模块
 * 自己的 `decodeXmlEntities()` 处理——只认 XML 预定义的五种与数字引用，不做递归。
 *
 * 列表阶段**不解析磁力**：RSS 里根本没有磁力，只有条目页链接（见 `resolve.ts`）。
 */
import { XMLParser } from 'fast-xml-parser';
import { isAllowedMikanHost } from '~shared/download-defaults';
import { parseEpisodeNumber } from '~server/src/utils/episode-number';

/** 搜索 RSS 的体积上限；`RSS/Classic` 实测约 83 KB，2MB 已经很宽松 */
export const MIKAN_RSS_MAX_BYTES = 2 * 1024 * 1024;

export interface MikanItem {
	/** 条目页 URL 末段的 40 位 infohash（小写）；磁力与去重都以它为键 */
	hash: string;
	title: string;
	/** 条目页地址；host 已过白名单 */
	pageUrl: string;
	/** 字节数；`contentLength` 有时是合集总大小，UI 上标注「约」 */
	sizeBytes?: number;
	/** ISO 时间串；蜜柑的 pubDate 不带时区，按北京时间解释 */
	publishedAt?: string;
	/** 从标题解析出的集号，可能不是官方集号 */
	episodeNumber?: number;
	/** 标题首段的字幕组名（`[NC-Raws]`）；列表阶段的近似值 */
	groupName?: string;
}

const parser = new XMLParser({
	ignoreAttributes: false,
	attributeNamePrefix: '@_',
	textNodeName: '#text',
	// 外部 XML：不展开实体，避免 XXE 与实体炸弹
	processEntities: false,
	trimValues: true,
	ignoreDeclaration: true,
	ignorePiTags: true,
	allowBooleanAttributes: true,
});

/**
 * 解析蜜柑的 RSS（`/RSS/Search` 与 `/RSS/Classic` 同构）。
 *
 * 条目页地址一律以 RSS 给出的链接为准，但每一条都要复检 host 白名单——
 * 镜像被投毒或页面里塞了外站链接时，不能让它们混进结果里。
 */
export function parseMikanRss(xml: string): MikanItem[] {
	let document: unknown;
	try {
		document = parser.parse(xml);
	} catch {
		return [];
	}
	const channel = pick(record(document)?.rss, 'channel');
	const entries = toArray(pick(channel, 'item'));
	const items: MikanItem[] = [];
	const seen = new Set<string>();
	for (const entry of entries) {
		const item = toItem(entry);
		if (!item || seen.has(item.hash)) {
			continue;
		}
		seen.add(item.hash);
		items.push(item);
	}
	return items;
}

/** 单条解析；任何一项不合法就整条丢弃（列表里少一条不影响使用） */
function toItem(entry: unknown): MikanItem | undefined {
	const node = record(entry);
	if (!node) {
		return undefined;
	}
	const title = text(pick(node, 'title'));
	if (!title) {
		return undefined;
	}
	const url = pageUrlOf(pick(node, 'link'));
	if (!url) {
		return undefined;
	}
	// 链接可能是外站（投毒/镜像），host 不在白名单就无法按 hash 拼地址，直接剔掉
	if (!isAllowedMikanHost(url.hostname)) {
		return undefined;
	}
	const hash = hashOf(url);
	if (!hash) {
		return undefined;
	}

	const sizeBytes = sizeOf(node);
	const publishedAt = publishedAtOf(node);
	const episodeNumber = parseEpisodeNumber(title);
	const groupName = groupNameOf(title);
	return {
		hash,
		title,
		pageUrl: url.toString(),
		...(sizeBytes ? { sizeBytes } : {}),
		...(publishedAt ? { publishedAt } : {}),
		...(episodeNumber !== undefined ? { episodeNumber } : {}),
		...(groupName ? { groupName } : {}),
	};
}

/** 条目页 URL 的末段必须是 40 位 hex；这是「按 hash 拼地址」的唯一依据 */
function hashOf(url: URL): string | undefined {
	const segments = url.pathname.split('/').filter(Boolean);
	const last = segments.at(-1)?.toLowerCase();
	return last && /^[a-f0-9]{40}$/.test(last) ? last : undefined;
}

function pageUrlOf(value: unknown): URL | undefined {
	const raw = text(value);
	if (!raw) {
		return undefined;
	}
	try {
		const url = new URL(raw);
		return url.protocol === 'https:' || url.protocol === 'http:' ? url : undefined;
	} catch {
		return undefined;
	}
}

/**
 * 大小：`<torrent><contentLength>` → `<enclosure length>` → 描述末尾的 `[657.06 MB]`。
 *
 * 第一次出现的值不一定等于单集大小（合集条目会给总大小），所以 UI 必须标「约」。
 */
function sizeOf(node: Record<string, unknown>) {
	const torrent = record(pick(node, 'torrent'));
	const candidates = [
		pick(torrent, 'contentLength'),
		attribute(pick(node, 'enclosure'), 'length'),
		viaDescription(text(pick(node, 'description'))),
	];
	for (const candidate of candidates) {
		const value = typeof candidate === 'number' ? candidate : Number(text(candidate));
		if (Number.isFinite(value) && value > 0) {
			return value;
		}
	}
	return 0;
}

/** 描述里的 `[657.06 MB]`；没有时返回 undefined（`Number(undefined)` 会是 NaN） */
function viaDescription(description: string | undefined) {
	const match = description?.match(/\[\s*([\d.]+)\s*([KMGT]B)\s*\]/i);
	if (!match) {
		return undefined;
	}
	const units: Record<string, number> = { KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4 };
	return Math.round(Number(match[1]) * (units[match[2]!.toUpperCase()] ?? 1));
}

/**
 * 发布时间。
 *
 * `<torrent><pubDate>2022-03-30T13:01:38.139</pubDate>` **不带时区**，蜜柑是北京时间站点，
 * 按 `+08:00` 解释；RSS 顶层的 `<pubDate>` 是 RFC 822，带 `+0800`，直接交给 Date。
 */
function publishedAtOf(node: Record<string, unknown>) {
	const torrent = record(pick(node, 'torrent'));
	const raw = text(pick(torrent, 'pubDate')) ?? text(pick(node, 'pubDate'));
	if (!raw) {
		return undefined;
	}
	const local = raw.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2}(?:\.\d+)?)$/);
	const date = new Date(local ? `${local[1]}T${local[2]}+08:00` : raw);
	return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

/** 标题首段的字幕组名；长度限 40 字，避免把整段标题当组名 */
function groupNameOf(title: string) {
	const match = title.match(/^\s*\[([^\]]{1,40})\]/);
	return match?.[1]?.trim() || undefined;
}

/** 只取对象节点；数组取第一个（同名字段重复出现时） */
function record(value: unknown): Record<string, unknown> | undefined {
	if (Array.isArray(value)) {
		return value.length ? record(value[0]) : undefined;
	}
	return value && typeof value === 'object' ? (value as Record<string, unknown>) : undefined;
}

/** 字段可能是数组（重复标签），也可能整个缺省 */
function pick(source: unknown, key: string): unknown {
	const node = record(source);
	return node ? node[key] : undefined;
}

function toArray(value: unknown): unknown[] {
	if (Array.isArray(value)) {
		return value;
	}
	return value === undefined || value === null ? [] : [value];
}

/** 字段可能是字符串、数字，或带 `#text` 的对象（CDATA 与属性混排时） */
function text(value: unknown): string | undefined {
	if (typeof value === 'string') {
		return decodeXmlEntities(value).trim() || undefined;
	}
	if (typeof value === 'number') {
		return String(value);
	}
	const node = record(value);
	if (!node) {
		return undefined;
	}
	return text(node['#text']);
}

function attribute(value: unknown, name: string) {
	const node = record(value);
	return node ? node[`@_${name}`] : undefined;
}

/**
 * XML 预定义实体与数字引用的解码。
 *
 * `processEntities: false` 之后 `&amp;` 会原样留在字符串里（标题与磁力链接都会中招），
 * 这里只处理 `&amp; &lt; &gt; &quot; &apos;` 与 `&#nn;` / `&#xhh;`，**不递归展开**：
 * 外部 XML 里自定义实体一律当普通文本，不做任何替换。
 */
export function decodeXmlEntities(value: string): string {
	return value.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, (entity) => {
		const body = entity.slice(1, -1);
		if (body[0] === '#') {
			const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : Number(body.slice(1));
			return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
		}
		return NAMED_ENTITIES[body.toLowerCase()] ?? entity;
	});
}

const NAMED_ENTITIES: Record<string, string> = {
	amp: '&',
	lt: '<',
	gt: '>',
	quot: '"',
	apos: "'",
};
