import { describe, expect, it } from 'vitest';
import { findSeasonIdOfEpisode } from '../../web/src/utils/lastWatched';

/** 用普通对象构造，领域对象在结构上满足工具层的季/集身份结构 */
function season(id: string, episodes: string[]) {
	return { id, episodes: episodes.map((episodeId) => ({ id: episodeId })) };
}

describe('findSeasonIdOfEpisode', () => {
	it('返回集所在的季', () => {
		const seasons = [season('s1', ['e1', 'e2']), season('s2', ['e3'])];
		expect(findSeasonIdOfEpisode(seasons, 'e1')).toBe('s1');
		expect(findSeasonIdOfEpisode(seasons, 'e3')).toBe('s2');
	});

	it('集 ID 为空时返回空串', () => {
		expect(findSeasonIdOfEpisode([season('s1', ['e1'])], '')).toBe('');
	});

	it('没有季或季内没有集时返回空串', () => {
		expect(findSeasonIdOfEpisode([], 'e1')).toBe('');
		expect(findSeasonIdOfEpisode([season('s1', [])], 'e1')).toBe('');
	});

	it('集不在本页季列表里时返回空串', () => {
		expect(findSeasonIdOfEpisode([season('s1', ['e1'])], 'other')).toBe('');
	});
});
