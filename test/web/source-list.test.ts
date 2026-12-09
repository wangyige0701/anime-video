import { describe, expect, it } from 'vitest';
import type { SourceItem } from '@/api/source';
import {
	UNGROUPED_LABEL,
	formatEpisodeLabel,
	formatSourceSize,
	formatSourceTime,
	groupSourceItems,
	orderGroupsByPreferred,
} from '@/utils/sourceList';

function item(overrides: Partial<SourceItem>): SourceItem {
	return {
		hash: 'a'.repeat(40),
		title: '资源',
		pageUrl: 'https://mikanime.tv/Home/Episode/' + 'a'.repeat(40),
		...overrides,
	};
}

describe('资源列表整理', () => {
	it('按字幕组分组，条目多的组排在前面', () => {
		const groups = groupSourceItems([
			item({ hash: '1'.repeat(40), groupName: 'NC-Raws' }),
			item({ hash: '2'.repeat(40), groupName: 'Lilith-Raws' }),
			item({ hash: '3'.repeat(40), groupName: 'NC-Raws' }),
			item({ hash: '4'.repeat(40) }),
		]);

		expect(groups.map((group) => group.name)).toEqual(['NC-Raws', 'Lilith-Raws', UNGROUPED_LABEL]);
		expect(groups[0]!.items).toHaveLength(2);
	});

	it('组内按集号降序；没有集号时按发布时间降序，两者都没有的排最后', () => {
		const groups = groupSourceItems([
			item({ hash: '1'.repeat(40), groupName: 'G', episodeNumber: 3, publishedAt: '2026-01-01T00:00:00.000Z' }),
			item({ hash: '2'.repeat(40), groupName: 'G', episodeNumber: 10, publishedAt: '2026-01-02T00:00:00.000Z' }),
			item({ hash: '3'.repeat(40), groupName: 'G', publishedAt: '2026-01-03T00:00:00.000Z' }),
			item({ hash: '4'.repeat(40), groupName: 'G' }),
		]);

		expect(groups[0]!.items.map((entry) => entry.hash[0])).toEqual(['2', '1', '3', '4']);
	});

	it('没有字幕组前缀的条目归到「未标注字幕组」', () => {
		expect(groupSourceItems([item({})])[0]!.name).toBe(UNGROUPED_LABEL);
	});

	/**
	 * 分组以**站点的字幕组名**为准：发布者写在标题里的前缀可能已经改名
	 * （实测站点的「Kirara Fantasia」组下全是 `[黒ネズミたち]` 的条目）。
	 */
	it('有站点组名时优先用它，标题前缀只作兜底', () => {
		const groups = groupSourceItems([
			item({
				hash: '1'.repeat(40),
				groupName: '黒ネズミたち',
				subgroupId: '615',
				subgroupName: 'Kirara Fantasia',
			}),
			item({
				hash: '2'.repeat(40),
				groupName: '黒ネズミたち',
				subgroupId: '615',
				subgroupName: 'Kirara Fantasia',
			}),
			item({ hash: '3'.repeat(40), groupName: '黒ネズミたち' }),
		]);

		expect(groups.map((group) => group.name)).toEqual(['Kirara Fantasia', '黒ネズミたち']);
		expect(groups[0]!.items).toHaveLength(2);
	});

	it('按站点字幕组列表的顺序排 tab，列表外的组排在后面', () => {
		const groups = groupSourceItems(
			[
				item({ hash: '1'.repeat(40), subgroupName: '三明治摆烂组' }),
				item({ hash: '2'.repeat(40), subgroupName: '生肉/不明字幕' }),
				item({ hash: '3'.repeat(40), subgroupName: '未在列表里的组' }),
				item({ hash: '4'.repeat(40) }),
			],
			['生肉/不明字幕', '三明治摆烂组'],
		);

		// 站点顺序在前；映射不到的组按条目数排；「未标注」垫底
		expect(groups.map((group) => group.name)).toEqual([
			'生肉/不明字幕',
			'三明治摆烂组',
			'未在列表里的组',
			UNGROUPED_LABEL,
		]);
	});

	it('体积按量级选单位；缺省或 0 时不给文案', () => {
		expect(formatSourceSize(657 * 1024 ** 2)).toBe('657 MB');
		expect(formatSourceSize(3865470464)).toBe('3.6 GB');
		expect(formatSourceSize(688977)).toBe('673 KB');
		expect(formatSourceSize(undefined)).toBe('');
		expect(formatSourceSize(0)).toBe('');
	});

	it('时间格式化：今年不重复年份，跨年补年份，非法值给空串', () => {
		const now = new Date();
		const thisYear = new Date(now.getFullYear(), 2, 30, 21, 5).toISOString();
		expect(formatSourceTime(thisYear)).toBe('03-30 21:05');

		expect(formatSourceTime('2019-03-30T13:01:38.000Z')).toMatch(/^2019-/);
		expect(formatSourceTime(undefined)).toBe('');
		expect(formatSourceTime('not-a-date')).toBe('');
	});

	it('集号补齐两位，没有集号时显示「合集 / 其它」', () => {
		expect(formatEpisodeLabel(item({ episodeNumber: 8 }))).toBe('EP 08');
		expect(formatEpisodeLabel(item({ episodeNumber: 1085 }))).toBe('EP 1085');
		expect(formatEpisodeLabel(item({}))).toBe('合集 / 其它');
	});

	/**
	 * 「记忆的字幕组排最前」不等于「只显示它」：顺序变了，组数与条目一条不少。
	 * 记忆里那个组这次没发资源时也不能凭空造一个空 tab。
	 */
	it('记忆的字幕组提到最前，其余保持原顺序', () => {
		const groups = groupSourceItems([
			item({ hash: '1'.repeat(40), groupName: 'A' }),
			item({ hash: '2'.repeat(40), groupName: 'A' }),
			item({ hash: '3'.repeat(40), groupName: 'B' }),
			item({ hash: '4'.repeat(40), groupName: 'C' }),
			item({ hash: '5'.repeat(40), groupName: 'C' }),
			item({ hash: '6'.repeat(40), groupName: 'C' }),
		]);
		expect(groups.map((group) => group.name)).toEqual(['C', 'A', 'B']);

		const ordered = orderGroupsByPreferred(groups, 'B');
		expect(ordered.map((group) => group.name)).toEqual(['B', 'C', 'A']);
		// 组数与组内条目不变：只是排序
		expect(ordered).toHaveLength(3);
		expect(ordered.reduce((total, group) => total + group.items.length, 0)).toBe(6);
	});

	it('记忆的组这次没出现时顺序原样，不造空 tab', () => {
		const groups = groupSourceItems([item({ hash: '1'.repeat(40), groupName: 'A' })]);
		expect(orderGroupsByPreferred(groups, '不存在组').map((group) => group.name)).toEqual(['A']);
		expect(orderGroupsByPreferred(groups, '').map((group) => group.name)).toEqual(['A']);
	});
});
