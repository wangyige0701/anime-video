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

const xml = await fs.readFile(new URL('./fixtures/mikan-search.xml', import.meta.url), 'utf8');
/** 真实响应裁剪（2026-12）：5 条 / 5 个字幕组，含无组名前缀的「多国字幕」条目 */
const realXml = await fs.readFile(new URL('./fixtures/mikan-search-real.xml', import.meta.url), 'utf8');
const realEpisode = await fs.readFile(new URL('./fixtures/mikan-episode-real.html', import.meta.url), 'utf8');
const realHash = '79194551494f86c6e151688f9c03440a71ed9c87';
let directory: string;

beforeEach(async () => {
	directory = await fs.mkdtemp(path.join(os.tmpdir(), 'anime-mikan-'));
	process.env.ANIME_VIDEO_DATA_DIR = directory;
	clearSettingsCache();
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

/**
 * 番剧维度补全。
 *
 * 关键词搜索只按标题匹配，实测用整条季标题去搜，一部动画常常只剩一两个字幕组能命中；
 * 拿番剧 id 再去拉 `/RSS/Bangumi?bangumiId=` 才能覆盖全部字幕组。三步里任何一步失败
 * 都只能降级，不能让搜索整体失败。
 */
describe('蜜柑搜索：按番剧补全字幕组', () => {
	it('搜到番剧 id 后合并全部条目，去重且保留两段来源', async () => {
		const bangumiFeed = `<rss version="2.0"><channel><item><title>[另一个组] 乱世千金 - 09</title><link>https://mikanime.tv/Home/Episode/${'b'.repeat(40)}</link><description>x[300 MB]</description></item><item><title>[ANi]  乱世千金 - 10</title><link>https://mikanime.tv/Home/Episode/c205b70875eb609f8e99af106cc422619ab1f61c</link></item></channel></rss>`;
		requestTextWithRetry.mockImplementation(async (url: string) => {
			if (url.includes('/RSS/Search')) {
				return { status: 200, headers: {}, text: realXml };
			}
			if (url.includes('/Home/Episode/')) {
				return { status: 200, headers: {}, text: realEpisode };
			}
			if (url.includes('/RSS/Bangumi?bangumiId=4058')) {
				return { status: 200, headers: {}, text: bangumiFeed };
			}
			return { status: 404, headers: {}, text: '' };
		});

		const result = await searchMikan('乱世千金');

		expect(result.bangumiId).toBe(4058);
		expect(result.scopes).toEqual(['keyword', 'bangumi']);
		// 关键词 5 条 + 番剧新增 1 条；重复 hash 只留一条
		expect(result.items).toHaveLength(6);
		expect(result.items.filter((item) => item.hash === 'c205b70875eb609f8e99af106cc422619ab1f61c')).toHaveLength(1);
		expect(result.items.some((item) => item.groupName === '另一个组')).toBe(true);

		// 三次请求的地址：关键词 → 首条条目页 → 番剧 RSS
		const urls = requestTextWithRetry.mock.calls.map((call) => call[0] as string);
		expect(urls[0]).toContain('/RSS/Search?searchstr=');
		expect(urls[1]).toBe(`https://mikanime.tv/Home/Episode/${realHash}`);
		expect(urls[2]).toBe('https://mikanime.tv/RSS/Bangumi?bangumiId=4058');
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
