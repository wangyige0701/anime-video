import { describe, expect, it } from 'vitest';
import {
	canMoveBy,
	createPlaylist,
	findPlaylistIndex,
	getRelativeEntry,
	groupPlaylist,
	type PlaylistSeason,
} from '../../web/src/player/playlist';

const series = { id: 'series-1', title: '系列' };
const seasons: PlaylistSeason[] = [
	{
		id: 'season-1',
		title: '第一季',
		episodes: [
			{ id: 'episode-1', title: '第一集', path: 'a.mkv', kind: 'main' },
			{ id: 'episode-2', title: '第二集', path: 'b.mkv', kind: 'main' },
		],
	},
	{
		id: 'season-2',
		title: '第二季',
		episodes: [{ id: 'episode-3', title: '第三集', path: 'c.mkv', kind: 'special' }],
	},
];

describe('createPlaylist', () => {
	it('按季顺序与季内顺序摊平，并复用系列标题', () => {
		const entries = createPlaylist(series, seasons);
		expect(entries.map((entry) => entry.episodeId)).toEqual(['episode-1', 'episode-2', 'episode-3']);
		expect(entries[2]).toMatchObject({
			seriesId: 'series-1',
			seriesTitle: '系列',
			seasonId: 'season-2',
			seasonTitle: '第二季',
			episodeTitle: '第三集',
			videoPath: 'c.mkv',
			episodeKind: 'special',
		});
	});

	it('集类型随条目带到播放器', () => {
		const entries = createPlaylist(series, seasons);
		expect(entries.map((entry) => entry.episodeKind)).toEqual(['main', 'main', 'special']);
	});

	it('空季列表返回空数组', () => {
		expect(createPlaylist(series, [])).toEqual([]);
	});
});

describe('groupPlaylist', () => {
	it('按季分组并保持进入顺序', () => {
		const groups = groupPlaylist(createPlaylist(series, seasons));
		expect(groups.map((group) => group.id)).toEqual(['season-1', 'season-2']);
		expect(groups[0]?.episodes.map((entry) => entry.episodeId)).toEqual(['episode-1', 'episode-2']);
	});

	it('空列表返回空数组', () => {
		expect(groupPlaylist([])).toEqual([]);
	});
});

describe('findPlaylistIndex', () => {
	it('同时匹配季与集，避免跨季同 ID 误命中', () => {
		const entries = createPlaylist(series, seasons);
		expect(findPlaylistIndex(entries, 'season-1', 'episode-1')).toBe(0);
		expect(findPlaylistIndex(entries, 'season-2', 'episode-1')).toBe(-1);
	});

	it('参数为空或集不在列表内时返回 -1', () => {
		const entries = createPlaylist(series, seasons);
		expect(findPlaylistIndex(entries, '', 'episode-1')).toBe(-1);
		expect(findPlaylistIndex(entries, 'season-1', '')).toBe(-1);
		expect(findPlaylistIndex(entries, 'season-1', 'missing')).toBe(-1);
	});
});

describe('getRelativeEntry 与 canMoveBy', () => {
	it('在第一集不能上一集，最后一集不能下一集', () => {
		const entries = createPlaylist(series, seasons);
		expect(canMoveBy(entries, 0, -1)).toBe(false);
		expect(canMoveBy(entries, 0, 1)).toBe(true);
		expect(canMoveBy(entries, entries.length - 1, 1)).toBe(false);
		expect(canMoveBy(entries, entries.length - 1, -1)).toBe(true);
	});

	it('越界位置返回 undefined，空列表全部不可移动', () => {
		const entries = createPlaylist(series, seasons);
		expect(getRelativeEntry(entries, 0, -1)).toBeUndefined();
		expect(getRelativeEntry(entries, entries.length - 1, 1)).toBeUndefined();
		expect(getRelativeEntry(entries, -1, 1)).toBeUndefined();
		expect(canMoveBy([], 0, 1)).toBe(false);
	});
});
