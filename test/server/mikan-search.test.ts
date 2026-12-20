import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSettingsCache, getSettingsFile, updateSettings } from '~server/src/settings/store';

/**
 * 蜜柑搜索：只测「发什么请求、怎么映射、失败怎么说」，不真的出网。
 *
 * 出网那一层（隧道、超时、重试）由 `http.ts` 自己的语义保证；这里把
 * `requestTextWithRetry` 换成可控的假上游，看到达逻辑的是不是我们要的东西。
 */
const requestTextWithRetry = vi.hoisted(() => vi.fn());
vi.mock('~server/src/integrations/http', () => ({ requestTextWithRetry }));

const { searchMikan } = await import('~server/src/integrations/mikan/search');
const { clearMikanGroupsCache } = await import('~server/src/integrations/mikan/groups');
const { clearMikanResolveCache } = await import('~server/src/integrations/mikan/resolve');

const xml = await fs.readFile(new URL('./fixtures/mikan-search.xml', import.meta.url), 'utf8');
/** 真实响应裁剪（2026-12）：5 条 / 5 个字幕组，含无组名前缀的「多国字幕」条目 */
const realXml = await fs.readFile(new URL('./fixtures/mikan-search-real.xml', import.meta.url), 'utf8');
const realEpisode = await fs.readFile(new URL('./fixtures/mikan-episode-real.html', import.meta.url), 'utf8');
/** 番剧页裁剪（2026-12）：5 个字幕组 + 每组前缀，见 `mikan-groups.test.ts` */
const realBangumiPage = await fs.readFile(new URL('./fixtures/mikan-bangumi-page.html', import.meta.url), 'utf8');
const realHash = '79194551494f86c6e151688f9c03440a71ed9c87';
let directory: string;

beforeEach(async () => {
	directory = await fs.mkdtemp(path.join(os.tmpdir(), 'anime-mikan-'));
	process.env.ANIME_VIDEO_DATA_DIR = directory;
	clearSettingsCache();
	clearMikanGroupsCache();
	// 条目页缓存也要清：上一个用例解析成功的番剧 id 会漏进「条目页失败」的用例
	clearMikanResolveCache();
	requestTextWithRetry.mockReset();
});

afterEach(async () => {
	clearSettingsCache();
	delete process.env.ANIME_VIDEO_DATA_DIR;
	await fs.rm(directory, { recursive: true, force: true });
});

describe('蜜柑搜索', () => {
	it('请求 RSS/Search 并解析成条目列表', async () => {
		requestTextWithRetry.mockResolvedValue({ status: 200, headers: {}, text: xml });

		const result = await searchMikan('进击的巨人');

		expect(result.provider).toBe('mikan');
		expect(result.baseUrl).toBe('https://mikanime.tv');
		expect(result.host).toBe('mikanime.tv');
		expect(result.keyword).toBe('进击的巨人');
		expect(result.limited).toBe(true);
		expect(result.items).toHaveLength(6);

		const [url, options] = requestTextWithRetry.mock.calls[0]!;
		expect(url).toBe(`https://mikanime.tv/RSS/Search?searchstr=${encodeURIComponent('进击的巨人')}`);
		expect(options.proxy).toBe('');
		expect(options.maxBytes).toBe(2 * 1024 * 1024);
	});

	it('关键词去掉首尾空白，使用设置里的镜像域名', async () => {
		await updateSettings({ download: { mikan: { baseUrl: 'https://mikanani.me' } } });
		requestTextWithRetry.mockResolvedValue({ status: 200, headers: {}, text: xml });

		const result = await searchMikan('  巨人  ');
		expect(result.keyword).toBe('巨人');
		expect(result.baseUrl).toBe('https://mikanani.me');
		expect(requestTextWithRetry.mock.calls[0]![0]).toContain('https://mikanani.me/RSS/Search?searchstr=');
	});

	it('200 但不是 RSS：按上游内容异常报 502，而不是返回空列表', async () => {
		requestTextWithRetry.mockResolvedValue({
			status: 200,
			headers: {},
			text: '<html><body>请先登录</body></html>',
		});

		await expect(searchMikan('巨人')).rejects.toMatchObject({ code: 502 });
		await expect(searchMikan('巨人')).rejects.toThrow('不是 RSS');
	});

	it('上游 5xx 报 502，429 原样报 429', async () => {
		requestTextWithRetry.mockResolvedValue({ status: 503, headers: {}, text: '' });
		await expect(searchMikan('巨人')).rejects.toMatchObject({ code: 502 });

		requestTextWithRetry.mockResolvedValue({ status: 429, headers: {}, text: '' });
		await expect(searchMikan('巨人')).rejects.toMatchObject({ code: 429 });
	});

	it('手改 settings.json 写出白名单外地址时拒绝请求', async () => {
		await fs.writeFile(
			getSettingsFile(),
			JSON.stringify({ download: { mikan: { baseUrl: 'https://evil.example' } } }),
			'utf8',
		);
		clearSettingsCache();

		await expect(searchMikan('巨人')).rejects.toMatchObject({ code: 400 });
		// 校验失败时不能先发请求
		expect(requestTextWithRetry).not.toHaveBeenCalled();
	});
});

/** 按结构生成最少字段的 RSS，避免每个用例重复拼 `<item>` */
function rssFeed(items: Array<{ title: string; hash: string }>): string {
	const body = items
		.map(({ title, hash }) => {
			const escaped = title.replace(/&/g, '&amp;').replace(/</g, '&lt;');
			return `<item><title>${escaped}</title><link>https://mikanime.tv/Home/Episode/${hash}</link></item>`;
		})
		.join('');
	return `<rss version="2.0"><channel>${body}</channel></rss>`;
}

/** 番剧页只保留字幕组锚点即可；解析器会取 id 与显示名 */
function groupsPage(groups: Array<[id: string, name: string]>): string {
	return groups
		.map(([id, name]) => `<a class="subgroup-name subgroup-${id}" data-anchor="#${id}">${name}</a>`)
		.join('');
}

/** 统一的假上游：关键词/条目页固定真实夹具，番剧维度按用例给 */
function mockMikanFeeds(fixtures: { bangumi?: string; page?: string; subgroups?: Record<string, string> }) {
	requestTextWithRetry.mockImplementation(async (url: string) => {
		if (url.includes('/RSS/Search')) {
			return { status: 200, headers: {}, text: realXml };
		}
		if (url.includes('/Home/Episode/')) {
			return { status: 200, headers: {}, text: realEpisode };
		}
		if (url.includes('/Home/Bangumi/')) {
			return fixtures.page === void 0
				? { status: 404, headers: {}, text: '' }
				: { status: 200, headers: {}, text: fixtures.page };
		}
		if (url.includes('/RSS/Bangumi')) {
			const subgroupId = new URL(url).searchParams.get('subgroupid');
			if (subgroupId) {
				const text = fixtures.subgroups?.[subgroupId];
				return text === void 0 ? { status: 404, headers: {}, text: '' } : { status: 200, headers: {}, text };
			}
			return fixtures.bangumi === void 0
				? { status: 404, headers: {}, text: '' }
				: { status: 200, headers: {}, text: fixtures.bangumi };
		}
		return { status: 404, headers: {}, text: '' };
	});
}

/**
 * 番剧维度补全。
 *
 * 关键词搜索只按标题匹配，实测用整条季标题去搜，一部动画常常只剩一两个字幕组能命中；
 * 拿番剧 id 再去拉 `/RSS/Bangumi?bangumiId=` 才能覆盖全部字幕组。字幕组归属只认
 * 按组 RSS（`&subgroupid=`）这个结构化来源：标题前缀是发布者自由命名的，不能拿来反推。
 */
describe('蜜柑搜索：按番剧补全字幕组', () => {
	it('合并关键词 / 番剧 / 按组 RSS，条目按站点字幕组标注且按 hash 去重', async () => {
		// 关键词 5 条（realXml） + 全局番剧新增 1 条；重复 hash 只留关键词那条
		const newHash = 'b'.repeat(40);
		mockMikanFeeds({
			bangumi: rssFeed([
				{ title: '重复条目', hash: realHash },
				{ title: '[另一个组] 乱世千金 - 09', hash: newHash },
			]),
			page: realBangumiPage,
			subgroups: {
				'202': rssFeed([
					{
						title: '乱世千金倪亚．利斯顿「凶乱令嬢ニア・リストン」Nia Liston S01E10 多国字幕',
						hash: realHash,
					},
				]),
				'583': rssFeed([{ title: '[ANi] 乱世千金 - 10', hash: 'c205b70875eb609f8e99af106cc422619ab1f61c' }]),
				'615': rssFeed([
					{ title: '[黒ネズミたち] 乱世千金 - 10', hash: '041e992b583ffb086533557f90c9ef7f95fb8d12' },
				]),
				'370': rssFeed([
					{
						title: '[三明治摆烂组&LoliHouse] 乱世千金 - 09',
						hash: '05bc0d672d39af96fcea5ed9340ca43194d2db28',
					},
				]),
				'1208': rssFeed([
					{ title: '[三明治摆烂组] 乱世千金 - 09', hash: '27030b0d35144b88c6f30d6a68af543efa1ef021' },
				]),
			},
		});

		const result = await searchMikan('乱世千金');
		const byHash = new Map(result.items.map((item) => [item.hash, item]));

		expect(result.bangumiId).toBe(4058);
		expect(result.scopes).toEqual(['keyword', 'bangumi']);
		expect(result.items).toHaveLength(6);
		expect(byHash.get(newHash)).toMatchObject({ groupName: '另一个组' });
		expect(byHash.get(newHash)?.subgroupName).toBeUndefined();

		// 按组 RSS 归属：显示名取站点组名，不取发布者前缀（`[黒ネズミたち]` → Kirara Fantasia）
		expect(byHash.get('041e992b583ffb086533557f90c9ef7f95fb8d12')).toMatchObject({
			groupName: '黒ネズミたち',
			subgroupId: '615',
			subgroupName: 'Kirara Fantasia',
		});
		// 关键词那条无前缀的多国字幕也被同一 hash 的按组 RSS 标成「生肉/不明字幕」
		expect(byHash.get(realHash)).toMatchObject({
			subgroupId: '202',
			subgroupName: '生肉/不明字幕',
		});
		// 合作发布：站点只有一个 LoliHouse 组，不拆成「三明治摆烂组&LoliHouse」
		expect(byHash.get('05bc0d672d39af96fcea5ed9340ca43194d2db28')).toMatchObject({
			subgroupId: '370',
			subgroupName: 'LoliHouse',
		});
		expect(byHash.get('c205b70875eb609f8e99af106cc422619ab1f61c')).toMatchObject({
			subgroupId: '583',
			subgroupName: 'ANi',
		});
		expect(byHash.get('27030b0d35144b88c6f30d6a68af543efa1ef021')).toMatchObject({
			subgroupId: '1208',
			subgroupName: '三明治摆烂组',
		});

		// 站点字幕组列表原样返回，前端按这个顺序排 tab
		expect(result.groups).toEqual([
			{ id: '202', name: '生肉/不明字幕' },
			{ id: '583', name: 'ANi' },
			{ id: '615', name: 'Kirara Fantasia' },
			{ id: '370', name: 'LoliHouse' },
			{ id: '1208', name: '三明治摆烂组' },
		]);

		// 请求：关键词 → 首条条目页 → 番剧 RSS / 番剧页（并行）→ 每个组各一次按组 RSS
		const urls = requestTextWithRetry.mock.calls.map((call) => call[0] as string);
		expect(urls[0]).toContain('/RSS/Search?searchstr=');
		expect(urls[1]).toBe(`https://mikanime.tv/Home/Episode/${realHash}`);
		expect(urls[2]).toBe('https://mikanime.tv/RSS/Bangumi?bangumiId=4058');
		expect(urls[3]).toBe('https://mikanime.tv/Home/Bangumi/4058');
		const subgroupUrls = urls.slice(4).map((url) => new URL(url));
		expect(subgroupUrls).toHaveLength(5);
		expect(subgroupUrls.every((url) => url.pathname === '/RSS/Bangumi')).toBe(true);
		expect(subgroupUrls.every((url) => url.searchParams.get('bangumiId') === '4058')).toBe(true);
		expect(subgroupUrls.map((url) => url.searchParams.get('subgroupid')).sort()).toEqual(
			['1208', '202', '370', '583', '615'].sort(),
		);
	});

	it('真实畸形标题：43 集与无前缀 v2 版本按站点组 RSS 准确归属，不靠标题文案猜', async () => {
		const hashes = {
			fsd43: '040b1de0395e99a507cd7bb7fe346719e535ac0c',
			fsd35: 'e9161a56bebde3a5715bdb9171a0e9449bfbf1af',
			v2: '56932f0d00cc40da7b8bfd83a573205d3ee379dc',
		};
		// 全局番剧 RSS 包含 3 条（43 集缺左 `【`、35 集缺右 `]`、v2 版没有组前缀）
		const bangumiFeed = rssFeed([
			{ title: 'FSD粉羽社】名侦探光之美少女 [43][我的搭档][1080P][中日双语]', hash: hashes.fsd43 },
			{ title: '【FSD粉羽社】名侦探光之美少女 [35[恋爱的名侦探 ][1080P][中日双语]', hash: hashes.fsd35 },
			{ title: '名侦探光之美少女！ - EP27 v2 [简／繁] (1080p H.264 AAC SRTx2)', hash: hashes.v2 },
		]);
		mockMikanFeeds({
			bangumi: bangumiFeed,
			page: groupsPage([
				['202', '生肉/不明字幕'],
				['614', 'FSD粉羽社'],
			]),
			// 站点按组接口：614 返回 FSD 的 43/35 集（含标题里缺左括号的 43 集）
			subgroups: {
				'202': rssFeed([
					{ title: '名侦探光之美少女！ - EP27 v2 [简／繁] (1080p H.264 AAC SRTx2)', hash: hashes.v2 },
				]),
				'614': rssFeed([
					{ title: 'FSD粉羽社】名侦探光之美少女 [43][我的搭档][1080P][中日双语]', hash: hashes.fsd43 },
					{ title: '【FSD粉羽社】名侦探光之美少女 [35[恋爱的名侦探 ][1080P][中日双语]', hash: hashes.fsd35 },
				]),
			},
		});

		const result = await searchMikan('名侦探光之美少女！');
		const byHash = new Map(result.items.map((item) => [item.hash, item]));

		// 43 集标题缺左括号、解析不出标题前缀，但按组 RSS 仍把它归到 FSD粉羽社
		expect(byHash.get(hashes.fsd43)).toMatchObject({
			subgroupId: '614',
			subgroupName: 'FSD粉羽社',
			episodeNumber: 43,
		});
		expect(byHash.get(hashes.fsd43)?.groupName).toBeUndefined();
		// 缺右括号的 [35[ 不猜集号，归属同样来自按组 RSS
		expect(byHash.get(hashes.fsd35)).toMatchObject({ subgroupId: '614', subgroupName: 'FSD粉羽社' });
		expect(byHash.get(hashes.fsd35)?.episodeNumber).toBeUndefined();
		// v2 是发布者自由命名：不解析 `EP27 v2` 的集号，站点按组 RSS 说它属于「生肉/不明字幕」
		expect(byHash.get(hashes.v2)).toMatchObject({
			subgroupId: '202',
			subgroupName: '生肉/不明字幕',
		});
		expect(byHash.get(hashes.v2)?.episodeNumber).toBeUndefined();
		expect(result.groups?.map((group) => group.name)).toEqual(['生肉/不明字幕', 'FSD粉羽社']);
	});

	it('按组 RSS 拿不到时只保留全局番剧结果，不退回标题前缀猜站点组', async () => {
		// 全局番剧 RSS 有 615 的条目，但所有按组 RSS 都 404
		mockMikanFeeds({
			bangumi: rssFeed([
				{ title: '[黒ネズミたち] 乱世千金 - 10', hash: '041e992b583ffb086533557f90c9ef7f95fb8d12' },
			]),
			page: realBangumiPage,
		});

		const result = await searchMikan('乱世千金');
		const item = result.items.find((entry) => entry.hash === '041e992b583ffb086533557f90c9ef7f95fb8d12')!;

		expect(item.groupName).toBe('黒ネズミたち');
		expect(item.subgroupId).toBeUndefined();
		expect(item.subgroupName).toBeUndefined();
		// 组列表与番剧补全范围仍然如实给出，前端按前缀兜底展示
		expect(result.groups).toHaveLength(5);
		expect(result.scopes).toEqual(['keyword', 'bangumi']);
	});

	it('同一个 hash 被两个组 RSS 同时返回时不猜归属，宁可不标注', async () => {
		const hash = 'c'.repeat(40);
		const feed = rssFeed([{ title: '[甲组] 某动画 - 09', hash }]);
		mockMikanFeeds({
			// 全局番剧 RSS 失败也没关系：按组 RSS 仍提供了番剧维度结果
			page: groupsPage([
				['1', '甲组'],
				['2', '乙组'],
			]),
			subgroups: { '1': feed, '2': feed },
		});

		const result = await searchMikan('乱世千金');
		const items = result.items.filter((item) => item.hash === hash);
		expect(items).toHaveLength(1);
		expect(items[0]!.groupName).toBe('甲组');
		expect(items[0]!.subgroupId).toBeUndefined();
		expect(items[0]!.subgroupName).toBeUndefined();
		expect(result.groups).toEqual([
			{ id: '1', name: '甲组' },
			{ id: '2', name: '乙组' },
		]);
		// 按组 RSS 成功也算番剧维度补全
		expect(result.scopes).toEqual(['keyword', 'bangumi']);
	});

	it('番剧页失败但全局番剧 RSS 成功：仍补全条目，只是没有站点组列表', async () => {
		const hash = 'b'.repeat(40);
		mockMikanFeeds({ bangumi: rssFeed([{ title: '[另一个组] 乱世千金 - 09', hash }]) });

		const result = await searchMikan('乱世千金');
		expect(result.items.some((item) => item.hash === hash)).toBe(true);
		expect(result.groups).toBeUndefined();
		expect(result.scopes).toEqual(['keyword', 'bangumi']);
	});

	it('条目页给不出番剧 id 时只返回关键词结果，并如实标注范围', async () => {
		requestTextWithRetry.mockImplementation(async (url: string) => {
			if (url.includes('/RSS/Search')) {
				return { status: 200, headers: {}, text: realXml };
			}
			// 条目页改版/抓不到：解析不出番剧 id
			return { status: 404, headers: {}, text: '' };
		});

		const result = await searchMikan('乱世千金');
		expect(result.bangumiId).toBeUndefined();
		expect(result.scopes).toEqual(['keyword']);
		expect(result.items).toHaveLength(5);
		expect(requestTextWithRetry).toHaveBeenCalledTimes(2);
	});

	it('番剧 RSS 失败时降级为关键词结果，不让搜索整体报错', async () => {
		requestTextWithRetry.mockImplementation(async (url: string) => {
			if (url.includes('/RSS/Search')) {
				return { status: 200, headers: {}, text: realXml };
			}
			if (url.includes('/Home/Episode/')) {
				return { status: 200, headers: {}, text: realEpisode };
			}
			throw new Error('请求超时（15000ms）');
		});

		const result = await searchMikan('乱世千金');
		expect(result.scopes).toEqual(['keyword']);
		expect(result.items).toHaveLength(5);
	});
});
