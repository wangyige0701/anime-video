/**
 * 蜜柑 RSS 列表的解析。
 *
 * 结构定义按**真实响应**逐字段映射（夹具 `test/server/fixtures/mikan-search-real.xml`
 * 是 2026-12 从 `mikanime.tv/RSS/Search` 裁剪出来的原样片段）。层级：
 *
 * ```
 * rss > channel > item*            // 列表；`item` 只有一条时不是数组
 *   ├ title                        // 完整标题，字幕组写在首段 `[组名]`
 *   ├ link                         // 条目页 /Home/Episode/<40 位 infohash>
 *   ├ description                  // 标题 + `[大小]`（合集给总大小）
 *   ├ torrent(命名空间)             // contentLength + pubDate（不带时区）
 *   └ enclosure length=            // 备用大小
 * ```
 *
 * 解析器只用 `fast-xml-parser`（纯 JS）而不是正则拆 XML：`<torrent xmlns=…>`、CDATA、`&amp;`
 * 这三种情况正则都会出错。必须关闭实体展开（`processEntities: false`）：这份 XML 来自
 * 外部，不展开就没有 XXE 与实体炸弹的入口；代价是 `&amp;` 之类会原样留下，由本模块的
 * `decodeXmlEntities()` 处理——只认 XML 预定义的五种与数字引用，不做递归展开。
 *
 * **不用 `unknown` 鸭子类型**：XML 解析结果先交给 zod 校验（`feedSchema`），之后每一处取
 * 字段都是已声明的形状；形状不对（不是 RSS、镜像改版）直接返回空列表，不靠 `as` 硬转。
 *
 * 列表阶段**不解析磁力**：RSS 里根本没有磁力，只有条目页链接（见 `resolve.ts`）。
 */
import { isUndefined } from '@wang-yige/utils';
import { XMLParser } from 'fast-xml-parser';
import { z } from 'zod';
import { isAllowedMikanHost } from '~shared/download-defaults';
import { parseEpisodeNumber } from '~shared/episode-number';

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
	/**
	 * 站点「番剧-字幕组」id 与显示名（`groups.ts` 的按组 RSS 给出）。
	 *
	 * 与 `groupName` 的区别：`groupName` 是发布者写在标题里的前缀，`subgroupName` 是
	 * 站点字幕组列表里的名字，两者可能不同（发布者改名而站点关联没改）。归属来自
	 * `/RSS/Bangumi?bangumiId=…&subgroupid=…` 的结构化分组，与标题怎么写无关；
	 * 取不到时前端才退回用 `groupName` 展示。
	 */
	subgroupId?: string;
	subgroupName?: string;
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
 * 文本字段。
 *
 * 真实响应里 `title` / `link` / `description` / `contentLength` 都是纯字符串，
 * 但 XML 解析器对「CDATA + 属性混排」的节点会给 `{ '#text': ... }`，对纯数字给 number。
 * 三种形态都在这里收口成 `string`，下游不再需要 `typeof` 判断。
 */
const textField = z
	.union([z.string(), z.number(), z.object({ '#text': z.union([z.string(), z.number()]) }).loose()])
	.transform((value) => (typeof value === 'object' ? String(value['#text']) : String(value)));

/** 单条 `<item>`：除标题与链接外都可缺省（镜像可能不给 `torrent` / `enclosure`） */
const itemSchema = z
	.object({
		title: textField,
		link: textField,
		description: textField.optional(),
		/** 少数镜像把 pubDate 放在 item 层 */
		pubDate: textField.optional(),
		torrent: z
			.object({
				contentLength: textField.optional(),
				pubDate: textField.optional(),
			})
			.loose()
			.optional(),
		enclosure: z.object({ '@_length': textField.optional() }).loose().optional(),
	})
	.loose();

/** 整份 feed：只关心 `rss.channel.item`，其余字段（title/description/link）用不上 */
const feedSchema = z
	.object({
		rss: z
			.object({
				channel: z.object({ item: z.union([itemSchema, z.array(itemSchema)]).optional() }).loose(),
			})
			.loose(),
	})
	.loose();

type FeedItem = z.infer<typeof itemSchema>;

/**
 * 解析蜜柑的 RSS（`/RSS/Search`、`/RSS/Bangumi` 与 `/RSS/Classic` 同构）。
 *
 * 条目页地址一律以 RSS 给出的链接为准，但每一条都要复检 host 白名单——
 * 镜像被投毒或页面里塞了外站链接时，不能让它们混进结果里。
 */
export function parseMikanRss(xml: string): MikanItem[] {
	const feed = feedSchema.safeParse(readXml(xml));
	if (!feed.success) {
		return [];
	}
	const entries = asArray(feed.data.rss.channel.item);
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

/** XML → 普通对象；解析异常按「不是 feed」处理，交给 schema 判失败 */
function readXml(xml: string): unknown {
	try {
		return parser.parse(xml);
	} catch {
		return null;
	}
}

/** 单条解析；任何一项不合法就整条丢弃（列表里少一条不影响使用） */
function toItem(entry: FeedItem): MikanItem | undefined {
	const title = plainText(entry.title, 300);
	if (!title) {
		return void 0;
	}
	const url = pageUrlOf(entry.link);
	if (!url) {
		return void 0;
	}
	// 链接可能是外站（投毒/镜像），host 不在白名单就无法按 hash 拼地址，直接剔掉
	if (!isAllowedMikanHost(url.hostname)) {
		return void 0;
	}
	const hash = hashOf(url);
	if (!hash) {
		return void 0;
	}

	const sizeBytes = sizeOf(entry);
	const publishedAt = publishedAtOf(entry);
	const episodeNumber = parseEpisodeNumber(title);
	const groupName = groupNameOf(title);
	return {
		hash,
		title,
		pageUrl: url.toString(),
		...(sizeBytes ? { sizeBytes } : {}),
		...(publishedAt ? { publishedAt } : {}),
		...(!isUndefined(episodeNumber) ? { episodeNumber } : {}),
		...(groupName ? { groupName } : {}),
	};
}

/** 条目页 URL 的末段必须是 40 位 hex；这是「按 hash 拼地址」的唯一依据 */
function hashOf(url: URL): string | undefined {
	const segments = url.pathname.split('/').filter(Boolean);
	const last = segments.at(-1)?.toLowerCase();
	return last && /^[a-f0-9]{40}$/.test(last) ? last : void 0;
}

function pageUrlOf(raw: string | undefined): URL | undefined {
	if (!raw) {
		return void 0;
	}
	try {
		const url = new URL(raw);
		return url.protocol === 'https:' || url.protocol === 'http:' ? url : void 0;
	} catch {
		return void 0;
	}
}

/**
 * 大小：`<torrent><contentLength>` → `<enclosure length>` → 描述末尾的 `[657.06 MB]`。
 *
 * 第一次出现的值不一定等于单集大小（合集条目会给总大小），所以 UI 必须标「约」。
 */
function sizeOf(entry: FeedItem) {
	const candidates = [entry.torrent?.contentLength, entry.enclosure?.['@_length'], viaDescription(entry.description)];
	for (const candidate of candidates) {
		const value = Number(candidate);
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
		return void 0;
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
function publishedAtOf(entry: FeedItem) {
	const raw = entry.torrent?.pubDate ?? entry.pubDate;
	if (!raw) {
		return void 0;
	}
	const local = raw.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2}(?:\.\d+)?)$/);
	const date = new Date(local ? `${local[1]}T${local[2]}+08:00` : raw);
	return Number.isNaN(date.getTime()) ? void 0 : date.toISOString();
}

/**
 * 标题首段的字幕组前缀；没有前缀时返回空串。
 *
 * 蜜柑的发布者习惯把组名写在标题最前面，但**标记不止一种**：ASCII 方括号
 * （`[NC-Raws] …`）之外，中文组常用【】——`【喵萌奶茶屋】★10月新番★…`、
 * `【TSDM字幕组】[…]`。只认 `[]` 时这些条目会被当成「没有前缀」，
 * 而「无前缀」是所有组共用的兜底桶，最后全被算到第一个无前缀组头上
 * （实测：一部番的 55 条「无前缀」条目全落到「悠哈璃羽字幕社」，喵萌奶茶屋与
 * TSDM字幕组两个 tab 直接空了）。
 *
 * 兜底语义不变：空串是「没有前缀」这类不带前缀发布的桶，**不折叠成 undefined**，
 * 两处调用方（RSS 解析、未映射条目的前端兜底分组）要能区分「没有前缀」与「没取到」。
 *
 * 用逐字符状态机扫描标题首段，不再用正则跨段匹配：
 * - 只从标题开头的 `[` 或 `【` 认起，只认与之同种的闭括号 `]` / `】`；
 * - 组名片段里一旦出现任何括号就中止：`[35[恋爱的名侦探 ]` 这种缺右括号的集号不会被
 *   一路匹配到后面的 `]`，把 `35[恋爱的名侦探` 当成组名；
 * - **缺左括号的形态（`FSD粉羽社】…` 这种站点发布错误）不猜前缀**，返回空串；
 *   那条第 43 集的归属由按组 RSS（`subgroupId` / `subgroupName`）给出，不靠标题。
 */
export function groupPrefixOf(title: string): string {
	let index = 0;
	while (index < title.length && /\s/.test(title[index]!)) {
		index++;
	}
	const open = title[index];
	const close = open === '[' ? ']' : open === '【' ? '】' : '';
	if (!close) {
		return '';
	}
	const start = index + 1;
	for (let cursor = start; cursor < title.length && cursor - start < 40; cursor++) {
		const char = title[cursor]!;
		if (char === close) {
			const inner = title.slice(start, cursor);
			return inner ? plainText(inner, 40) : '';
		}
		// 组名里不允许再出现括号：提前出现的括号说明这段不是完整前缀
		if (char === '[' || char === ']' || char === '【' || char === '】') {
			return '';
		}
	}
	return '';
}

/** 标题首段的字幕组名；没有前缀时不返回该字段（收藏层面的近似值，UI 可缺省） */
function groupNameOf(title: string) {
	return groupPrefixOf(title) || void 0;
}

/** `item` 只有一条时是对象，多条时是数组 */
function asArray(value: FeedItem | FeedItem[] | undefined): FeedItem[] {
	if (Array.isArray(value)) {
		return value;
	}
	return value ? [value] : [];
}

/**
 * 外部文本的净化。
 *
 * 解码 XML 实体 → 去掉控制字符与双向文本覆写（`U+202A~202E`、`U+2066~2069`，后者能把
 * 文件名/标题显示顺序翻转，属于欺骗性展示）→ 折叠空白 → 截断。
 * 只做「文本层」的净化：它不是 HTML 转义，也不会阻止渲染层之外的用途；
 * 本项目把这些字符串**只当纯文本渲染**（模板插值），从不拼进 HTML。
 */
export function plainText(value: string, maxLength = 300): string {
	const cleaned = decodeXmlEntities(value)
		// eslint-disable-next-line no-control-regex -- 要的就是把控制字符挑出来
		.replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
	return cleaned.length > maxLength ? [...cleaned].slice(0, maxLength).join('') : cleaned;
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
