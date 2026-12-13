import { describe, expect, it } from 'vitest';
import type { Episode } from '@/data/episode';
import { createVideoPlayData } from '@/utils/videoPlay';

/**
 * 详情页交给播放器的数据。
 *
 * 系列详情页与季详情页共用这一处映射：字段漏一个的表现不是报错，而是播放器里
 * 标题/路径空掉，很难从类型上发现，所以这里把每个字段都钉住。
 */

/** 只用到映射涉及的四个字段，其余交给类型断言 */
function episode(fields: Partial<Episode> = {}) {
	return {
		id: 'ep-1',
		title: '第 01 集',
		path: 'E:/动画/某动画/第 1 季/第 01 集.mp4',
		kind: 'main',
		...fields,
	} as unknown as Episode;
}

describe('createVideoPlayData', () => {
	it('把系列、季、集的展示字段逐个交给播放器', () => {
		const data = createVideoPlayData({
			series: { id: 'series-1', title: '某动画' },
			season: { id: 'season-1', title: '第 1 季' },
			episode: episode({ kind: 'special' }),
		});

		expect(data).toEqual({
			seriesTitle: '某动画',
			seriesId: 'series-1',
			seasonTitle: '第 1 季',
			seasonId: 'season-1',
			episodeTitle: '第 01 集',
			episodeId: 'ep-1',
			episodeKind: 'special',
			videoPath: 'E:/动画/某动画/第 1 季/第 01 集.mp4',
		});
	});

	it('标题与路径为空时回落空串，不把 undefined 交给播放器', () => {
		const data = createVideoPlayData({
			series: { id: '', title: '' },
			season: { id: 'season-1', title: '' },
			episode: episode({ title: '', path: '' }),
		});

		expect(data.seriesTitle).toBe('');
		expect(data.seasonTitle).toBe('');
		expect(data.episodeTitle).toBe('');
		expect(data.videoPath).toBe('');
		expect(data.seriesId).toBe('');
		// 集 id 由调用方保证非空（两页都在调用前判过 `episode.id`），这里原样透传
		expect(data.episodeId).toBe('ep-1');
	});
});
