import { describe, expect, it } from 'vitest';
import {
	EPISODE_KIND_MAX_LENGTH,
	episodeKindLabel,
	episodeKinds,
	isEpisodeKind,
	normalizeEpisodeKind,
} from '~shared/episode-kind';

describe('集类型标记归一化', () => {
	it('预设值不区分大小写，中文预设文案也归一成对应值', () => {
		expect(normalizeEpisodeKind('OVA')).toBe('ova');
		expect(normalizeEpisodeKind('oad')).toBe('oad');
		expect(normalizeEpisodeKind('Special')).toBe('special');
		expect(normalizeEpisodeKind('特别篇')).toBe('special');
		expect(normalizeEpisodeKind('  特别篇  ')).toBe('special');
	});

	it('正片、空值与未匹配占位都归为 main', () => {
		expect(normalizeEpisodeKind('main')).toBe('main');
		expect(normalizeEpisodeKind('MAIN')).toBe('main');
		expect(normalizeEpisodeKind('正片')).toBe('main');
		expect(normalizeEpisodeKind('unmatched')).toBe('main');
		expect(normalizeEpisodeKind('')).toBe('main');
		expect(normalizeEpisodeKind('   ')).toBe('main');
		expect(normalizeEpisodeKind(null)).toBe('main');
		expect(normalizeEpisodeKind(void 0)).toBe('main');
		expect(normalizeEpisodeKind(123)).toBe('main');
	});

	it('自定义文案折叠连续空白并截断到长度上限', () => {
		expect(normalizeEpisodeKind('  剧 场  版  ')).toBe('剧 场 版');
		const long = '非常长的自定义标记'.repeat(5);
		expect(normalizeEpisodeKind(long)).toBe(long.slice(0, EPISODE_KIND_MAX_LENGTH));
	});

	it('isEpisodeKind 只接受去空白后非空且不超过上限的标记', () => {
		expect(isEpisodeKind('main')).toBe(true);
		expect(isEpisodeKind('ova')).toBe(true);
		expect(isEpisodeKind('番外')).toBe(true);
		expect(isEpisodeKind('')).toBe(false);
		expect(isEpisodeKind('   ')).toBe(false);
		expect(isEpisodeKind('unmatched')).toBe(false);
		expect(isEpisodeKind('a'.repeat(EPISODE_KIND_MAX_LENGTH + 1))).toBe(false);
		expect(isEpisodeKind(void 0)).toBe(false);
	});
});

describe('集类型标记展示文案', () => {
	it('正片不展示，预设用固定文案，自定义原样展示', () => {
		expect(episodeKindLabel('main')).toBe('');
		expect(episodeKindLabel('正片')).toBe('');
		expect(episodeKindLabel('special')).toBe('特别篇');
		expect(episodeKindLabel('ova')).toBe('OVA');
		expect(episodeKindLabel('oad')).toBe('OAD');
		expect(episodeKindLabel('剧场版')).toBe('剧场版');
		expect(episodeKindLabel('unmatched')).toBe('');
	});

	it('预设列表覆盖特别篇、OVA、OAD', () => {
		expect(episodeKinds.map((item) => [item.value, item.label])).toEqual([
			['special', '特别篇'],
			['ova', 'OVA'],
			['oad', 'OAD'],
		]);
	});
});
