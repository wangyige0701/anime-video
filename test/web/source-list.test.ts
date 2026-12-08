import { describe, expect, it } from 'vitest';
import type { SourceItem } from '@/api/source';
import {
	UNGROUPED_LABEL,
	formatEpisodeLabel,
	formatSourceSize,
	formatSourceTime,
	groupSourceItems,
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
});
