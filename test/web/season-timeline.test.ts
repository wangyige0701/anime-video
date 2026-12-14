import { describe, expect, it } from 'vitest';
import type { SeasonSlot } from '~types/videos';
import type { Episode } from '@/data/episode';
import { buildSeasonRows, canPlaySeasonRow, fileNameOf, slotTitleOf } from '@/utils/seasonTimeline';

describe('季内行点击播放', () => {
	it('普通剧集可播放，占位不可播放', () => {
		expect(canPlaySeasonRow('episode', false)).toBe(true);
		expect(canPlaySeasonRow('slot', false)).toBe(false);
	});

	it('编辑集数或集标题期间的点击不可播放', () => {
		expect(canPlaySeasonRow('episode', true)).toBe(false);
		expect(canPlaySeasonRow('slot', true)).toBe(false);
	});
});

/** 只用到 id / sort / path / episodeNumber，其余交给类型断言 */
function episode(id: string, sort: number, episodeNumber?: number, fileName = `${id}.mp4`) {
	return {
		id,
		sort,
		path: `C:/library/系列/第 1 季/${fileName}`,
		title: fileName,
		episodeNumber,
	} as unknown as Episode;
}

function slot(number: number, title = '') {
	return { id: `slot-${number}`, number, title, kind: 'main' } as SeasonSlot;
}

const summarize = (rows: ReturnType<typeof buildSeasonRows>) =>
	rows.map((row) => (row.kind === 'episode' ? row.episode.id : `slot:${row.slot.number}`));

describe('季内行合并', () => {
	it('没有占位时按 sort 排序，不看传入顺序（顺序就是拖拽/写入后的位置）', () => {
		const rows = buildSeasonRows([episode('e3', 2), episode('e1', 1)], []);
		expect(summarize(rows)).toEqual(['e1', 'e3']);
	});

	it('有占位时按位置混排，缺口落在正确位置', () => {
		const rows = buildSeasonRows([episode('e1', 1), episode('e2', 2), episode('e5', 5)], [slot(3), slot(4)]);
		expect(summarize(rows)).toEqual(['e1', 'e2', 'slot:3', 'slot:4', 'e5']);
	});

	it('集号与文件名都不参与排序：只看 sort', () => {
		// 补进来的第 5 集排在第 4 位（sort=4），标签仍是它自己的集号
		const rows = buildSeasonRows(
			[episode('e1', 1, void 0, '第 01 集.mp4'), episode('e5', 4, 5, '第 05 集.mp4')],
			[slot(2), slot(3)],
		);
		expect(summarize(rows)).toEqual(['e1', 'slot:2', 'slot:3', 'e5']);
	});

	it('同一位置既有文件又有占位时文件在前（文件是事实，占位只是预期）', () => {
		const rows = buildSeasonRows([episode('e5', 5)], [slot(5)]);
		expect(summarize(rows)).toEqual(['e5', 'slot:5']);
	});

	it('占位按集号插在对应位置，小数集号不影响位置', () => {
		const rows = buildSeasonRows([episode('e19', 19, 18.5), episode('e20', 20)], [slot(18), slot(19)]);
		expect(summarize(rows)).toEqual(['slot:18', 'e19', 'slot:19', 'e20']);
	});

	it('占位行 key 与集 id 不冲突，标题缺省时有可读文案', () => {
		const rows = buildSeasonRows([episode('slot-5', 5)], [slot(5)]);
		expect(rows.map((row) => (row.kind === 'episode' ? row.episode.id : row.slot.id))).toEqual([
			'slot-5',
			'slot-5',
		]);
		expect(slotTitleOf(slot(7))).toBe('第 7 集');
		expect(slotTitleOf(slot(7, '第七集'))).toBe('第七集');
	});

	it('从绝对路径取文件名（Windows 反斜杠与正斜杠都认）', () => {
		expect(fileNameOf('C:/a/b/第 01 集.mp4')).toBe('第 01 集.mp4');
		expect(fileNameOf('C:\\a\\b\\第 02 集.mkv')).toBe('第 02 集.mkv');
	});
});
