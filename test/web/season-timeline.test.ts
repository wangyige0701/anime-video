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

/** 只用到 id 与 path 两个字段，其余交给类型断言 */
function episode(id: string, fileName: string, episodeNumber?: number) {
	return { id, path: `C:/library/系列/第 1 季/${fileName}`, title: fileName, episodeNumber } as unknown as Episode;
}

function slot(number: number, title = '') {
	return { id: `slot-${number}`, number, title, kind: 'main' } as SeasonSlot;
}

const summarize = (rows: ReturnType<typeof buildSeasonRows>) =>
	rows.map((row) => (row.kind === 'episode' ? row.episode.id : `slot:${row.slot.number}`));

describe('季内行合并', () => {
	it('没有占位时保持原有顺序（真实集的顺序由用户拖拽决定，不能重排）', () => {
		const rows = buildSeasonRows([episode('e3', '第 03 集.mp4'), episode('e1', '第 01 集.mp4')], []);
		expect(summarize(rows)).toEqual(['e3', 'e1']);
	});

	it('有占位时按集号混排，缺口落在正确位置', () => {
		const rows = buildSeasonRows(
			[episode('e1', '第 01 集 a.mp4'), episode('e2', '第 02 集 b.mp4'), episode('e5', '第 05 集 e.mp4')],
			[slot(3, '第三集'), slot(4, '第四集')],
		);
		expect(summarize(rows)).toEqual(['e1', 'e2', 'slot:3', 'slot:4', 'e5']);
	});

	it('已保存的小数集号优先于文件名，插在占位与整数集之间', () => {
		const rows = buildSeasonRows(
			[episode('e1', '第 01 集.mp4'), episode('e19', '特别篇.mp4', 18.5), episode('e20', '第 20 集.mp4')],
			[slot(18), slot(19)],
		);
		expect(summarize(rows)).toEqual(['e1', 'slot:18', 'e19', 'slot:19', 'e20']);
	});

	it('同一集号既有文件又有占位时文件在前（文件是事实，占位只是预期）', () => {
		const rows = buildSeasonRows([episode('e5', '第 05 集.mp4')], [slot(5)]);
		expect(summarize(rows)).toEqual(['e5', 'slot:5']);
	});

	it('解析不出集号的集排在末尾，且保持原有相对顺序', () => {
		const rows = buildSeasonRows(
			[episode('sp2', '特别篇 02.mp4'), episode('e1', '第 01 集.mp4'), episode('sp1', 'OVA.mp4')],
			[slot(2)],
		);
		expect(summarize(rows)).toEqual(['e1', 'slot:2', 'sp2', 'sp1']);
	});

	it('占位行 key 与集 id 不冲突，标题缺省时有可读文案', () => {
		const rows = buildSeasonRows([episode('slot-5', '第 05 集.mp4')], [slot(5)]);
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
