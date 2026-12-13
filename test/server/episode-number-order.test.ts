import { describe, expect, it } from 'vitest';
import { insertEpisodeNumbers } from '~server/data/episode-number-order';

describe('集数数字插入现有顺序', () => {
	it('小数集号插在相邻整数之间，旧集仍保持原有相对顺序', () => {
		const current = [
			{ id: 'a', sort: 1 },
			{ id: 'b', sort: 2 },
			{ id: 'c', sort: 3 },
			{ id: 'sp', sort: 4 },
		];
		expect(insertEpisodeNumbers(current, new Map([['sp', 2.5]]))).toEqual(['a', 'b', 'sp', 'c']);
	});

	it('同时同步多个集号，0 在最前，重复集号保持旧顺序', () => {
		const current = [
			{ id: 'b', sort: 1 },
			{ id: 'a', sort: 2 },
			{ id: 'c', sort: 3 },
		];
		expect(
			insertEpisodeNumbers(
				current,
				new Map([
					['a', 0],
					['b', 1.5],
					['c', 1.5],
				]),
			),
		).toEqual(['a', 'b', 'c']);
	});

	it('没有更新时保留原排序，已有数字与无数字旧集混合比较', () => {
		const current = [
			{ id: 'a', sort: 1, episodeNumber: 1 },
			{ id: 'b', sort: 2 },
			{ id: 'c', sort: 3, episodeNumber: 30 },
		];
		expect(insertEpisodeNumbers(current, new Map())).toEqual(['a', 'b', 'c']);
		expect(insertEpisodeNumbers(current, new Map([['c', 1.5]]))).toEqual(['a', 'c', 'b']);
	});
});
