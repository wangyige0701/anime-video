import fs from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { parseMikanBangumiPage } from '~server/src/integrations/mikan/groups';

/**
 * 番剧页的字幕组解析。
 *
 * 夹具 `mikan-bangumi-page.html` 裁自真实响应（`mikanime.tv/Home/Bangumi/4058`，
 * 2026-12）：左侧字幕组列表 + 每组条目。这里只取「站点字幕组 id 与显示名」，
 * 条目的组归属改由按组 RSS 给出，不再从标题前缀反推。
 */
const html = await fs.readFile(new URL('./fixtures/mikan-bangumi-page.html', import.meta.url), 'utf8');

describe('番剧页字幕组列表', () => {
	it('按左侧列表顺序解析 id 与显示名，HTML 实体已解码', () => {
		const groups = parseMikanBangumiPage(html);

		expect(groups).toEqual([
			{ id: '202', name: '生肉/不明字幕' },
			{ id: '583', name: 'ANi' },
			{ id: '615', name: 'Kirara Fantasia' },
			{ id: '370', name: 'LoliHouse' },
			{ id: '1208', name: '三明治摆烂组' },
		]);
	});

	it('用 HTML 解析器认锚点：属性顺序、引号、标签大小写都不影响，标签文字里的括号不参与判断', () => {
		const page = `<A data-anchor="#9" class='subgroup-name subgroup-9'>喵萌奶茶屋</A>
			<div class="subgroup-text" id="9"><a class="magnet-link-wrap" href="/Home/Episode/${'a'.repeat(40)}">【喵萌奶茶屋】★10月新番★ 学生会也有洞 - 09</a></div>`;

		expect(parseMikanBangumiPage(page)).toEqual([{ id: '9', name: '喵萌奶茶屋' }]);
	});

	it('只有左侧字幕组列表算数，推荐位里的番剧链接不会变成组', () => {
		const page = `<a href="/Home/Bangumi/4058">推荐</a>
			<a class="subgroup-name subgroup-7" data-anchor="#7">唯一组</a>
			<div class="subgroup-text" id="7"><a class="magnet-link-wrap" href="/Home/Episode/${'a'.repeat(40)}">[X] 第 1 集</a></div>`;

		expect(parseMikanBangumiPage(page)).toEqual([{ id: '7', name: '唯一组' }]);
	});

	it('重复锚点只取第一个；组名为空或 class 没有数字 id 的跳过', () => {
		const page = `<a class="subgroup-name subgroup-7">先出现的组</a>
			<a class="subgroup-name subgroup-7">重复的组</a>
			<a class="subgroup-name subgroup-8">   </a>
			<a class="subgroup-name">没有 id</a>`;

		expect(parseMikanBangumiPage(page)).toEqual([{ id: '7', name: '先出现的组' }]);
	});

	it('组名里的字面实体不再二次解码（parse5 已解一层，plainText 传 decodeEntities: false）', () => {
		const page = `<a class="subgroup-name subgroup-8" data-anchor="#8">A&amp;amp;B</a>
			<a class="subgroup-name subgroup-9" data-anchor="#9">&#x4E09;&#x660E;&#x6CBB;&amp;LoliHouse</a>`;

		expect(parseMikanBangumiPage(page)).toEqual([
			{ id: '8', name: 'A&amp;B' },
			{ id: '9', name: '三明治&LoliHouse' },
		]);
	});

	it('不是番剧页（劫持页、登录页、改版）时返回空数组', () => {
		expect(parseMikanBangumiPage('<html><body>请先登录</body></html>')).toEqual([]);
		expect(parseMikanBangumiPage('')).toEqual([]);
	});
});
