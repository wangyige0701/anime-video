import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSettingsCache } from '~server/src/settings/store';

/**
 * 条目页解析磁力：不真的出网，出网层换成可控的假上游。
 *
 * 三条要守住的行为：
 * 1. 页面里有多条磁力时**只取 hash 匹配的那条**（推荐位、广告位会混进来）；
 * 2. `&amp;` 必须解码，否则第一个 tracker 之后的参数全被拼坏；
 * 3. 页面抓不到时回落成仅含 `xt` 的磁力，而不是让「复制磁力」直接失败。
 */
const requestTextWithRetry = vi.hoisted(() => vi.fn());
vi.mock('~server/src/integrations/http', () => ({ requestTextWithRetry }));

const { parseMikanEpisodePage, isValidMagnet, resolveMikanSource, clearMikanResolveCache } =
	await import('~server/src/integrations/mikan/resolve');

const html = await fs.readFile(new URL('./fixtures/mikan-episode.html', import.meta.url), 'utf8');
/**
 * 真实响应片段（2026-12 抓取）：页面**没有** `/Home/PublishGroup/<id>` 链接，
 * 字幕组只写在 `字幕组：生肉/不明字幕` 里且中文是数字实体；番剧 id 在 `/Home/Bangumi/4058`。
 */
const realHtml = await fs.readFile(new URL('./fixtures/mikan-episode-real.html', import.meta.url), 'utf8');
const realHash = '79194551494f86c6e151688f9c03440a71ed9c87';
const hash = '7bfe1076c29d621e57c7271b18080ba8bf545766';
let directory: string;

beforeEach(async () => {
	directory = await fs.mkdtemp(path.join(os.tmpdir(), 'anime-mikan-resolve-'));
	process.env.ANIME_VIDEO_DATA_DIR = directory;
	clearSettingsCache();
	clearMikanResolveCache();
	requestTextWithRetry.mockReset();
});

afterEach(async () => {
	clearSettingsCache();
	clearMikanResolveCache();
	delete process.env.ANIME_VIDEO_DATA_DIR;
	await fs.rm(directory, { recursive: true, force: true });
});

describe('条目页解析', () => {
	it('取到与 hash 匹配的磁力并解码实体', () => {
		const parsed = parseMikanEpisodePage(html, hash);

		expect(parsed.magnet).toBeDefined();
		// 推荐位那条（1234…）必须被跳过
		expect(parsed.magnet).toContain(`urn:btih:${hash}`);
		// 实体已解码：否则 `&amp;tr=` 会让后续 tracker 失效
		expect(parsed.magnet).not.toContain('&amp;');
		expect(parsed.magnet).toContain('&tr=');
		expect(parsed.magnet!.startsWith('magnet:?xt=urn:btih:')).toBe(true);
	});

	it('取到字幕组 id 与名称', () => {
		expect(parseMikanEpisodePage(html, hash).publishGroup).toEqual({ id: 338, name: 'NC-Raws' });
	});

	it('页面里没有目标磁力时不硬塞别的资源', () => {
		const parsed = parseMikanEpisodePage(html, 'f'.repeat(40));
		expect(parsed.magnet).toBeUndefined();
		// 字幕组与磁力无关，仍然可以取到
		expect(parsed.publishGroup).toEqual({ id: 338, name: 'NC-Raws' });
	});

	it('非法磁力被拒绝', () => {
		expect(isValidMagnet(`magnet:?xt=urn:btih:${hash}`)).toBe(true);
		expect(isValidMagnet(`magnet:?xt=urn:btih:${hash}&tr=http%3a%2f%2fx`)).toBe(true);
		expect(isValidMagnet('magnet:?xt=urn:btih:short')).toBe(false);
		expect(isValidMagnet('magnet:?dn=name')).toBe(false);
		expect(isValidMagnet('https://mikanime.tv/Home/Episode/x')).toBe(false);
		// 控制字符、空白、非 ASCII 与超长参数一律拒绝
		expect(isValidMagnet(`magnet:?xt=urn:btih:${hash}\u0000`)).toBe(false);
		expect(isValidMagnet(`magnet:?xt=urn:btih:${hash}&tr=bad space`)).toBe(false);
		expect(isValidMagnet(`magnet:?xt=urn:btih:${hash}&tr=中文`)).toBe(false);
		expect(isValidMagnet(`magnet:?xt=urn:btih:${hash}&tr=${'a'.repeat(4096)}`)).toBe(false);
	});

	it('只认 DOM 锚点：注释、data-href 与脚本里的磁力不参与', () => {
		const page = `<!-- <a href="magnet:?xt=urn:btih:${hash}&tr=comment">注释</a> -->
			<div data-href="magnet:?xt=urn:btih:${hash}&tr=attr"></div>
			<script>document.write('<a href="magnet:?xt=urn:btih:${hash}&tr=script">x</a>')</script>
			<A HREF="magnet:?xt=urn:btih:${hash}&amp;tr=http%3a%2f%2freal">真实</A>`;
		expect(parseMikanEpisodePage(page, hash).magnet).toBe(`magnet:?xt=urn:btih:${hash}&tr=http%3a%2f%2freal`);
	});

	it('新版字幕组文本只认 p.bangumi-info，正文里的「字幕组：」不算', () => {
		const page = `<p>字幕组：假信息</p>
			<p class="bangumi-info">字幕组：生肉/不明字幕</p>`;
		expect(parseMikanEpisodePage(page, hash).publishGroup).toEqual({ name: '生肉/不明字幕' });
	});

	it('番剧 id 优先取标题区链接，不被侧栏推荐或注释抢走', () => {
		const page = `<div class="related"><a href="/Home/Bangumi/9999">推荐</a></div>
			<!-- <a href="/Home/Bangumi/7777">注释</a> -->
			<p class="bangumi-title">
				<a href="/RSS/Bangumi?bangumiId=4058&subgroupid=202">RSS</a>
				<a href="/Home/Bangumi/4058#202">标题</a>
			</p>`;
		expect(parseMikanEpisodePage(page, hash).bangumiId).toBe(4058);
		expect(
			parseMikanEpisodePage('<p class="bangumi-title"><a href="/RSS/Bangumi?bangumiId=4059">RSS</a></p>', hash)
				.bangumiId,
		).toBe(4059);
	});

	it('真实页面：字幕组只有纯文本时取名字，取不到 id 也不丢组名', () => {
		const parsed = parseMikanEpisodePage(realHtml, realHash);
		// 数字实体（`&#x751F;…`）解码后是「生肉/不明字幕」
		expect(parsed.publishGroup).toEqual({ name: '生肉/不明字幕' });
		expect(parsed.magnet).toContain(`urn:btih:${realHash}`);
		expect(parsed.magnet).not.toContain('&amp;');
	});

	it('真实页面：取到番剧 id，供搜索补全其它字幕组', () => {
		expect(parseMikanEpisodePage(realHtml, realHash).bangumiId).toBe(4058);
	});

	it('老版页面没有番剧链接时 bangumiId 缺省', () => {
		expect(parseMikanEpisodePage(html, hash).bangumiId).toBeUndefined();
	});
});

describe('解析磁力（带缓存与回落）', () => {
	it('取到页面磁力，返回 source=page 与字幕组', async () => {
		requestTextWithRetry.mockResolvedValue({ status: 200, headers: {}, text: html });

		const result = await resolveMikanSource(hash);

		expect(result.source).toBe('page');
		expect(result.magnet).toContain(`urn:btih:${hash}`);
		expect(result.publishGroup).toEqual({ id: 338, name: 'NC-Raws' });
		const [url, options] = requestTextWithRetry.mock.calls[0]!;
		expect(url).toBe(`https://mikanime.tv/Home/Episode/${hash}`);
		expect(options.maxBytes).toBe(1024 * 1024);
	});

	it('同一 hash 10 分钟内只抓一次页面', async () => {
		requestTextWithRetry.mockResolvedValue({ status: 200, headers: {}, text: html });

		await resolveMikanSource(hash);
		await resolveMikanSource(hash);

		expect(requestTextWithRetry).toHaveBeenCalledTimes(1);
	});

	it('页面 404 时回落成只含 xt 的磁力', async () => {
		requestTextWithRetry.mockResolvedValue({ status: 404, headers: {}, text: '' });

		const result = await resolveMikanSource(hash);
		expect(result).toEqual({ hash, source: 'hash', magnet: `magnet:?xt=urn:btih:${hash}` });
	});

	it('真实页面：返回字幕组名字与番剧 id', async () => {
		requestTextWithRetry.mockResolvedValue({ status: 200, headers: {}, text: realHtml });

		const result = await resolveMikanSource(realHash);
		expect(result.source).toBe('page');
		expect(result.publishGroup).toEqual({ name: '生肉/不明字幕' });
		expect(result.bangumiId).toBe(4058);
	});

	it('页面抓取抛错（超时/代理不通）同样回落', async () => {
		requestTextWithRetry.mockRejectedValue(new Error('请求超时（15000ms）'));

		const result = await resolveMikanSource(hash);
		expect(result.source).toBe('hash');
	});

	it('页面里没有目标磁力时回落，且不缓存回落结果', async () => {
		requestTextWithRetry.mockResolvedValue({ status: 200, headers: {}, text: '<html></html>' });

		const first = await resolveMikanSource(hash);
		expect(first.source).toBe('hash');

		// 回退结果不缓存：网络恢复后应能重新拿到 tracker
		requestTextWithRetry.mockResolvedValue({ status: 200, headers: {}, text: html });
		const second = await resolveMikanSource(hash);
		expect(second.source).toBe('page');
		expect(requestTextWithRetry).toHaveBeenCalledTimes(2);
	});
});
