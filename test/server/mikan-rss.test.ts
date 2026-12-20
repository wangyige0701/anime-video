import fs from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { parseMikanRss } from '~server/src/integrations/mikan/rss';
import { decodeXmlEntities, groupPrefixOf, plainText } from '~server/src/integrations/mikan/text';

/**
 * 蜜柑 RSS 解析。
 *
 * `mikan-search.xml` 是手写夹具，专测边界（缺 contentLength、非法日期、外站链接、重复 hash）；
 * `mikan-search-real.xml` 是 2026-12 从 `mikanime.tv/RSS/Search` 原样裁剪的真实响应，
 * 用来守住「结构映射」本身——真实页面里才有的东西（`[组名&amp;组名]`、无组名前缀的多国字幕条目）都以它为准。
 */
const xml = await fs.readFile(new URL('./fixtures/mikan-search.xml', import.meta.url), 'utf8');
const realXml = await fs.readFile(new URL('./fixtures/mikan-search-real.xml', import.meta.url), 'utf8');

describe('蜜柑 RSS 解析', () => {
	it('按结构取标题、链接、大小、时间、集号与字幕组', () => {
		const items = parseMikanRss(xml);
		// 6 条合法：外站链接与非 hash 末段被剔除，重复 hash 只留第一条
		expect(items).toHaveLength(6);
		const first = items[0]!;
		expect(first.hash).toBe('c2018b52e9e0dd17dd378ed8ff7b28e3717fdaa2');
		expect(first.title).toContain('[7³ACG]');
		expect(first.pageUrl).toBe('https://mikanime.tv/Home/Episode/c2018b52e9e0dd17dd378ed8ff7b28e3717fdaa2');
		expect(first.sizeBytes).toBe(3865470464);
		expect(first.groupName).toBe('7³ACG');
		// 蜜柑的 pubDate 不带时区，按北京时间解释
		expect(first.publishedAt).toBe('2026-08-11T10:47:25.461Z');
	});

	it('从标题解析集号；解析不到时字段缺省', () => {
		const items = parseMikanRss(xml);
		const episode = items.find((item) => item.hash.startsWith('7bfe'))!;
		expect(episode.episodeNumber).toBe(8);
		// 剧场版标题里没有集号，不应该硬猜一个
		expect(items[0]!.episodeNumber).toBeUndefined();
	});

	it('大小按 contentLength → enclosure length → 描述方括号依次回落', () => {
		const items = parseMikanRss(xml);
		// 没有 torrent、只有 enclosure length 的那条
		expect(items.find((item) => item.hash.startsWith('0123'))!.sizeBytes).toBe(430112358);
		// 三者都没有时不给大小，不猜 0
		expect(items.find((item) => item.hash.startsWith('aaaa'))!.sizeBytes).toBeUndefined();
		// 只有描述里的 `[100 MB]` 可用
		expect(items.find((item) => item.hash === 'd'.repeat(40))!.sizeBytes).toBe(104_857_600);
		// contentLength 优先（描述里没有可用的方括号时）
		expect(items.find((item) => item.hash === 'c'.repeat(40))!.sizeBytes).toBe(308247756);
	});

	it('剔除白名单外 host 与末段不是 40 位 hex 的条目', () => {
		const items = parseMikanRss(xml);
		expect(items.some((item) => item.title.includes('外站链接'))).toBe(false);
		expect(items.some((item) => item.title.includes('末段不是资源标识'))).toBe(false);
	});

	it('同一 hash 只保留第一次出现', () => {
		const items = parseMikanRss(xml);
		const duplicates = items.filter((item) => item.hash === '7bfe1076c29d621e57c7271b18080ba8bf545766');
		expect(duplicates).toHaveLength(1);
		expect(duplicates[0]!.title).toContain('B-Global');
	});

	it('非法时间与缺失时间都不产生 publishedAt', () => {
		const items = parseMikanRss(xml);
		expect(items.find((item) => item.hash.startsWith('aaaa'))!.publishedAt).toBeUndefined();
		// RFC 822 格式直接交给 Date
		expect(items.find((item) => item.hash === 'c'.repeat(40))!.publishedAt).toBe('2022-03-30T05:01:38.000Z');
	});

	it('标题里的 &amp; 会被解码，但自定义实体不被展开', () => {
		const items = parseMikanRss(xml);
		expect(items.some((item) => item.title.includes('巨人 & 自由之翼'))).toBe(true);

		const crafted =
			'<rss><channel><item><title>&lt;x&gt; &amp; &amp;amp; &nbsp;</title><link>https://mikanime.tv/Home/Episode/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa</link></item></channel></rss>';
		const parsed = parseMikanRss(crafted);
		// `&amp;amp;` 只解一层；`&nbsp;` 不是 XML 预定义实体，原样保留
		expect(parsed[0]!.title).toBe('<x> & &amp; &nbsp;');
	});

	it('不是 RSS 的文本返回空列表，不抛错', () => {
		expect(parseMikanRss('这不是 XML')).toEqual([]);
		expect(parseMikanRss('')).toEqual([]);
	});

	it('实体解码只认预定义与数字引用，拒绝非法码位', () => {
		expect(decodeXmlEntities('a &amp; b')).toBe('a & b');
		expect(decodeXmlEntities('&#39;')).toBe("'");
		expect(decodeXmlEntities('&#x4e2d;')).toBe('中');
		expect(decodeXmlEntities('&unknown;')).toBe('&unknown;');
		expect(decodeXmlEntities('&#0;')).toBe('&#0;');
		expect(decodeXmlEntities('&#xD800;')).toBe('&#xD800;');
		expect(decodeXmlEntities('&#x110000;')).toBe('&#x110000;');
	});

	it('单条坏数据只丢那一条，不连累整份 feed', () => {
		const hash = 'e'.repeat(40);
		const crafted = `<rss><channel>
			<item><title>缺链接的坏条目</title></item>
			<item><title>[组] 正常条目 - 01</title><link>https://mikanime.tv/Home/Episode/${hash}</link></item>
			<item><title>链接末段不是 hash</title><link>https://mikanime.tv/Home/Episode/not-a-hash</link></item>
		</channel></rss>`;
		const items = parseMikanRss(crafted);
		expect(items).toHaveLength(1);
		expect(items[0]).toMatchObject({ hash, groupName: '组', episodeNumber: 1 });
	});

	it('真实响应：结构逐一映射到领域字段', () => {
		const items = parseMikanRss(realXml);
		expect(items).toHaveLength(5);

		const ani = items.find((item) => item.groupName === 'ANi')!;
		expect(ani.hash).toBe('c205b70875eb609f8e99af106cc422619ab1f61c');
		expect(ani.pageUrl).toBe('https://mikanime.tv/Home/Episode/c205b70875eb609f8e99af106cc422619ab1f61c');
		expect(ani.sizeBytes).toBe(393845152);
		// `pubDate` 不带时区，按北京时间解释后再转 ISO
		expect(ani.publishedAt).toBe('2026-12-08T12:55:53.389Z');
		expect(ani.episodeNumber).toBe(10);
	});

	it('真实响应：组名里的 &amp; 解码后仍是一个组名', () => {
		const items = parseMikanRss(realXml);
		expect(items.map((item) => item.groupName)).toContain('三明治摆烂组&LoliHouse');
	});

	it('真实响应：没有 `[组名]` 前缀的条目不给 groupName，不硬猜', () => {
		const items = parseMikanRss(realXml);
		const noGroup = items.find((item) => item.title.startsWith('乱世千金倪亚．利斯顿「凶乱令嬢'));
		expect(noGroup).toBeDefined();
		expect(noGroup!.groupName).toBeUndefined();
	});

	it('中文组名的【】前缀与 [] 同等对待：不认它会全落进空前缀桶', () => {
		// 实测：学生会也有洞 的 55 条【】条目全被算到第一个无前缀组，两个组直接空掉
		expect(groupPrefixOf('【喵萌奶茶屋】★10月新番★ 学生会也有洞 - 09')).toBe('喵萌奶茶屋');
		expect(groupPrefixOf('【TSDM字幕组】[学生会也有洞][09][1080P]')).toBe('TSDM字幕组');
		expect(groupPrefixOf('【悠哈璃羽字幕社】[脑洞学生会][09]')).toBe('悠哈璃羽字幕社');
		// ASCII 方括号不受影响
		expect(groupPrefixOf('[ANi] 学生会也有洞 - 10')).toBe('ANi');
		// 没有组名前缀时仍是空串（「生肉/不明字幕」那个桶）
		expect(groupPrefixOf('学生会也有洞 - 10 [1080p]')).toBe('');
	});

	it('缺左括号的前缀不猜：43 集仍解析集号，但组名留给按组 RSS', () => {
		// 2026-12 名侦探光之美少女 第 43 集：站点发布时缺了左 `【`
		expect(
			groupPrefixOf(
				'FSD粉羽社】名侦探光之美少女\\Star Detective Precure\\名探侦プリキュア [43][我的搭档][1080P]',
			),
		).toBe('');
		// 缺右括号的集号 `[35[…` 不能被当成组名前缀跨到后面的 `]`
		expect(groupPrefixOf('【FSD粉羽社】名侦探光之美少女 [35[恋爱的名侦探 ][1080P][中日双语]')).toBe('FSD粉羽社');
		expect(groupPrefixOf('[35[恋爱的名侦探 ][1080P][中日双语]')).toBe('');
		// 上限 40 按码位算（含 40，不含 41；代理对也只算一个码位）
		expect(groupPrefixOf(`[${'组'.repeat(40)}] 标题`)).toBe('组'.repeat(40));
		expect(groupPrefixOf(`[${'组'.repeat(41)}] 标题`)).toBe('');
		expect(groupPrefixOf(`[${'😀'.repeat(40)}] 标题`)).toBe('😀'.repeat(40));
		expect(groupPrefixOf(`[${'😀'.repeat(41)}] 标题`)).toBe('');
		// 空组名、未闭合与左右括号不同种都不算前缀
		expect(groupPrefixOf('[] 标题')).toBe('');
		expect(groupPrefixOf('[没有闭合 标题')).toBe('');
		expect(groupPrefixOf('【组] 标题')).toBe('');
		expect(groupPrefixOf('[组】 标题')).toBe('');
		expect(groupPrefixOf('[组[名]] 标题')).toBe('');
	});

	it('状态机按码位跳过空白、净化组名，且不对已解码文本二次解码实体', () => {
		expect(groupPrefixOf('\u00a0\u3000[组] 标题')).toBe('组');
		expect(groupPrefixOf('\t[组\t名] 标题')).toBe('组 名');
		expect(groupPrefixOf('[组\u202e名] 标题')).toBe('组 名');
		// 输入是已解码的标题文本：组名里的字面量 `&amp;` 不再被解成 `&`
		expect(groupPrefixOf('[A&amp;B] 标题')).toBe('A&amp;B');
		expect(groupPrefixOf('[  ] 标题')).toBe('');
	});

	it('真实样本：缺左括号条目不伪造 groupName，集号照常解析', () => {
		const crafted = `<rss version="2.0"><channel><item><title>FSD粉羽社】名侦探光之美少女 [43][我的搭档][1080P][中日双语]</title><link>https://mikanani.me/Home/Episode/${'a'.repeat(40)}</link></item></channel></rss>`;
		const items = parseMikanRss(crafted);
		expect(items).toHaveLength(1);
		expect(items[0]!.episodeNumber).toBe(43);
		expect(items[0]!.groupName).toBeUndefined();
	});

	it('plainText 去掉控制字符与双向覆写、折叠空白并按码位截断', () => {
		expect(plainText('a\u0000b\u202Ec  d')).toBe('a b c d');
		expect(plainText('a\u00a0\u3000\tb')).toBe('a b');
		expect(plainText('a\u200bb')).toBe('a b');
		expect(plainText('[组]', 2)).toBe('[组');
		// 截断按 Unicode 码位，不把代理对切成孤立代理项
		expect(plainText('😀😀😀', 2)).toBe('😀😀');
		// HTML 已由 parse5 解码时传 false：字面量 `&amp;` 保持原样
		expect(plainText('字幕组：A&amp;B', 100, { decodeEntities: false })).toBe('字幕组：A&amp;B');
		expect(plainText('字幕组：A&amp;B', 100)).toBe('字幕组：A&B');
	});
});
