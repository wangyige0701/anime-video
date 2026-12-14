import { describe, expect, it } from 'vitest';
import type { Episode as IEpisode, Season as ISeason } from '~types/videos';
import { Episode } from '@/data/episode';
import { Season } from '@/data/season';

/**
 * 季详情页拿到完整季 DTO 后写回本地实例。
 *
 * `Season` 与 `Episode` 都按 id 缓存，`new Season(dto)` 只会返回旧实例，所以同步写入
 * 之后必须能把新值写进已有实例——Bangumi 季级同步正是走这条路径：接口只回「写了哪些
 * 字段」，页面自己重取一次 DTO 再写回。漏掉集列表就会出现「同步完集标题/集号没变」。
 */

/** 季的集列表由 `Series.getSeriesDetail()` 装配时写入，这里按同样方式种入 */
function seed(season: Season, episodes: IEpisode[]) {
	season.setEpisodes(episodes.map((episode) => new Episode(episode)));
	return season;
}

function episodeDto(id: string, overrides: Partial<IEpisode> = {}): IEpisode {
	return {
		id,
		sort: 1,
		path: `${id}.mp4`,
		extension: 'mp4',
		title: `旧标题-${id}`,
		kind: 'main',
		sourceId: '',
		...overrides,
	} as IEpisode;
}

function seasonDto(id: string, episodes: IEpisode[], overrides: Partial<ISeason> = {}): ISeason {
	return {
		id,
		sort: 1,
		path: '第 1 季',
		title: '旧季标题',
		episodes,
		description: '',
		date: [],
		types: [],
		status: 0,
		images: [],
		subjectIds: [],
		asEntry: false,
		hostSeasonId: '',
		seriesId: 'series-1',
		slots: [],
		...overrides,
	} as ISeason;
}

describe('Season.syncFromDto', () => {
	it('季字段与集列表一起更新', () => {
		const season = seed(new Season(seasonDto('season-sync-a', [])), [episodeDto('ep-sync-a1')]);
		expect(season.title).toBe('旧季标题');
		expect(season.episodes[0]!.title).toBe('旧标题-ep-sync-a1');

		season.syncFromDto(
			seasonDto(
				'season-sync-a',
				[
					episodeDto('ep-sync-a1', {
						title: '第 1 话',
						kind: 'special',
						episodeNumber: 1,
						episodeNumberEnd: 3,
					}),
				],
				{ title: '新季标题' },
			),
		);

		expect(season.title).toBe('新季标题');
		expect(season.episodes[0]!.title).toBe('第 1 话');
		expect(season.episodes[0]!.kind).toBe('special');
		expect(season.episodes[0]!.episodeNumber).toBe(1);
		expect(season.episodes[0]!.episodeNumberEnd).toBe(3);
	});

	it('集顺序按 DTO 重建，缓存实例就地更新', () => {
		const first = episodeDto('ep-sync-b1', { sort: 1 });
		const second = episodeDto('ep-sync-b2', { sort: 2 });
		const season = seed(new Season(seasonDto('season-sync-b', [])), [first, second]);
		const original = season.episodes[0]!;

		// 同步按官方集号重排：ep-sync-b2 变成第 1 位
		season.syncFromDto(
			seasonDto('season-sync-b', [
				episodeDto('ep-sync-b2', { sort: 1, title: '第二话' }),
				episodeDto('ep-sync-b1', { sort: 2, title: '第一话' }),
			]),
		);

		expect(season.episodes.map((episode) => episode.id)).toEqual(['ep-sync-b2', 'ep-sync-b1']);
		// 缓存实例必须复用：换新对象会让播放列表与关系 ref 停在旧数据上
		expect(season.episodes[1]).toBe(original);
	});

	it('DTO 缺集列表时保留现有集，不清空', () => {
		const season = seed(new Season(seasonDto('season-sync-c', [])), [episodeDto('ep-sync-c1')]);
		const dto = seasonDto('season-sync-c', [], { title: '只有季字段' });
		delete (dto as { episodes?: IEpisode[] }).episodes;

		season.syncFromDto(dto);

		expect(season.title).toBe('只有季字段');
		expect(season.episodes).toHaveLength(1);
	});
});
