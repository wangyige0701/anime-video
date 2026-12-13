import fs from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { parseMikanBangumiPage } from '~server/src/integrations/mikan/groups';

/**
 * 番剧页的字幕组解析。
 *
 * 夹具 `mikan-bangumi-page.html` 裁自真实响应（`mikanime.tv/Home/Bangumi/4058`，
 * 2026-12）：左侧字幕组列表 + 每组两条条目。这组用例锁的是「组名以站点为准」，
 * 而不是发布者写在标题里的前缀。
 */
const html = await fs.readFile(new URL('./fixtures/mikan-bangumi-page.html', import.meta.url), 'utf8');

describe('番剧页字幕组列表', () => {
	it('按左侧列表顺序解析 id 与显示名，组名实体已解码', () => {
		const groups = parseMikanBangumiPage(html);

		expect(groups.map((group) => [group.id, group.name])).toEqual([
			['202', '生肉/不明字幕'],
			['583', 'ANi'],
			['615', 'Kirara Fantasia'],
			['370', 'LoliHouse'],
			['1208', '三明治摆烂组'],
		]);
	});

	it('每个组带上该组条目的标题前缀；空串代表没有前缀', () => {
		const prefixes = new Map(parseMikanBangumiPage(html).map((group) => [group.id, group.prefixes]));

		// 「生肉/不明字幕」的条目本来就不带 [组名]，空串是合法的映射键
		expect(prefixes.get('202')).toEqual(['']);
		expect(prefixes.get('583')).toEqual(['ANi']);
		// 关键样本：站点显示名与发布者前缀不同，正是需要这层映射的原因
		expect(prefixes.get('615')).toEqual(['黒ネズミたち']);
		// 合作发布：& 在页面里是 &amp;，解码后应与 RSS 标题前缀一致
		expect(prefixes.get('370')).toEqual(['三明治摆烂组&LoliHouse']);
		expect(prefixes.get('1208')).toEqual(['三明治摆烂组']);
	});

	it('中文组名的【】前缀也算前缀：只认 [] 会让它们都落进空前缀桶', () => {
		const page = `<a class="subgroup-name subgroup-9" data-anchor="#9">喵萌奶茶屋</a>
			<div class="subgroup-text" id="9"><a class="magnet-link-wrap" href="/Home/Episode/${'a'.repeat(40)}">【喵萌奶茶屋】★10月新番★ 学生会也有洞 - 09</a></div>`;

		expect(parseMikanBangumiPage(page)).toEqual([{ id: '9', name: '喵萌奶茶屋', prefixes: ['喵萌奶茶屋'] }]);
	});

	it('只有左侧字幕组列表算数，推荐位里的番剧链接不会变成组', () => {
		const page = `<a href="/Home/Bangumi/4058">推荐</a>
			<a class="subgroup-name subgroup-7" data-anchor="#7">唯一组</a>
			<div class="subgroup-text" id="7"><a class="magnet-link-wrap" href="/Home/Episode/${'a'.repeat(40)}">[X] 第 1 集</a></div>`;

		expect(parseMikanBangumiPage(page)).toEqual([{ id: '7', name: '唯一组', prefixes: ['X'] }]);
	});

	it('不是番剧页（劫持页、登录页、改版）时返回空数组', () => {
		expect(parseMikanBangumiPage('<html><body>请先登录</body></html>')).toEqual([]);
		expect(parseMikanBangumiPage('')).toEqual([]);
	});
});
