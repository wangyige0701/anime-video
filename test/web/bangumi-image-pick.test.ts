import { describe, expect, it } from 'vitest';
import type { BangumiPreviewResult } from '@/@types/bangumi-sync';
import type { BangumiCurrentSnapshot } from '@/utils/bangumiSync';
import {
	applyImagePicks,
	collectDownloadInput,
	countImagePicks,
	createLocalPick,
	createRemotePick,
	mapDownloadResults,
	remotePicksOf,
	resolvePicks,
	SERIES_IMAGE_NODE,
	sameRefs,
} from '@/utils/bangumiImagePick';

/**
 * 确认页的图片选择。
 *
 * 只测纯逻辑：可选项摊平、下载入参去重、结果回填、以及「只有图片变化时也要提交」。
 * 面板渲染与拖拽由浏览器实测，不在单测范围内。
 */

function snapshot(): BangumiCurrentSnapshot {
	return {
		series: { title: '', description: '', status: 0, types: [], images: ['.img/a.jpg'] },
		seasons: [
			{
				seasonId: 's1',
				title: '',
				description: '',
				status: 0,
				types: [],
				asEntry: false,
				subjectIds: [],
				episodeIds: [],
				episodeTitles: {},
				episodeKinds: {},
				images: ['.img/a.jpg'],
			},
		],
	};
}

function preview(): BangumiPreviewResult {
	return {
		seriesId: 'series-1',
		series: { title: '', description: '', date: null, status: 0, types: [], typesMatched: [], typesUnmatched: [] },
		seasons: [
			{
				seasonId: 's1',
				path: '第 1 季',
				fromTitle: '',
				title: '',
				alignment: 'rule',
				episodes: [],
				missing: [],
				notes: [],
				warnings: [],
				subjectIds: [123],
				profile: {
					title: '',
					description: '',
					date: null,
					status: 0,
					types: [],
					typesMatched: [],
					typesUnmatched: [],
				},
			},
		],
		subjects: [
			{ subjectId: 123, name: '某动画', nameCn: '', images: { large: 'l.jpg', common: 'c.jpg' } },
			{ subjectId: 456, name: '另一部', nameCn: '', images: {} },
		],
		warnings: [],
	};
}

describe('可选项摊平', () => {
	it('按条目 × 尺寸展开，丢掉没有地址的档位', () => {
		const picks = remotePicksOf([{ subjectId: 1, name: '', nameCn: '', images: { large: 'l', small: 's' } }]);
		expect(picks.map((pick) => pick.key)).toEqual(['bgm:1:large', 'bgm:1:small']);
		expect(picks[0]!.source).toBe('remote');
	});

	it('本地项带引用名，键与远程项不会相撞', () => {
		const pick = createLocalPick('.img/x.jpg', '/image/x.jpg');
		expect(pick.key).toBe('local:.img/x.jpg');
		expect(pick.source).toBe('local');
	});
});

describe('批量下载入参', () => {
	it('跨节点去重条目与尺寸', () => {
		const picks = [
			[createRemotePick(1, 'large', 'l'), createRemotePick(1, 'large', 'l')],
			[createRemotePick(2, 'common', 'c'), createLocalPick('.img/a.jpg', 'a')],
		];
		expect(collectDownloadInput(picks)).toEqual({ subjectIds: [1, 2], sizes: ['large', 'common'] });
	});

	it('没有任何远程项时两个数组都为空，调用方据此跳过下载', () => {
		expect(collectDownloadInput([[createLocalPick('.img/a.jpg', 'a')]])).toEqual({ subjectIds: [], sizes: [] });
	});
});

describe('下载结果回填', () => {
	it('按固定文件名前缀映射，created 与 skipped 都算成功', () => {
		const mapping = mapDownloadResults({
			created: ['.img/bgm-123-large.jpg'],
			skipped: ['.img/bgm-456-common.png'],
		});
		expect(mapping.get('bgm:123:large')).toBe('.img/bgm-123-large.jpg');
		// 扩展名由服务端嗅探决定，前端不能凭尺寸猜
		expect(mapping.get('bgm:456:common')).toBe('.img/bgm-456-common.png');
	});

	it('解析不到引用的项记为未解析，提交时跳过', () => {
		const picks = [createRemotePick(123, 'large', 'l'), createRemotePick(123, 'common', 'c')];
		const resolved = resolvePicks(picks, mapDownloadResults({ created: ['.img/bgm-123-large.jpg'], skipped: [] }));
		expect(resolved.refs).toEqual(['.img/bgm-123-large.jpg']);
		expect(resolved.unresolved.map((pick) => pick.key)).toEqual(['bgm:123:common']);
	});
});

describe('选择合并进提交', () => {
	const downloaded = mapDownloadResults({ created: ['.img/bgm-123-large.jpg'], skipped: [] });

	it('只有图片变化时也会补出这一项', () => {
		const { input } = applyImagePicks({
			input: {},
			preview: preview(),
			picks: { s1: [createLocalPick('.img/b.jpg', 'b')] },
			current: snapshot(),
			downloaded,
		});
		expect(input.seasons).toEqual([{ seasonId: 's1', images: ['.img/b.jpg'] }]);
	});

	it('顺序与当前一致时不上报，避免无意义的图集写入', () => {
		const { input } = applyImagePicks({
			input: {},
			preview: preview(),
			picks: { s1: [createLocalPick('.img/a.jpg', 'a')] },
			current: snapshot(),
			downloaded,
		});
		expect(input.seasons).toBeUndefined();
	});

	it('主节点图集单独提交，顺序即用户排序', () => {
		const { input } = applyImagePicks({
			input: {},
			preview: preview(),
			picks: {
				[SERIES_IMAGE_NODE]: [createRemotePick(123, 'large', 'l'), createLocalPick('.img/a.jpg', 'a')],
			},
			current: snapshot(),
			downloaded,
		});
		expect(input.series?.images).toEqual(['.img/bgm-123-large.jpg', '.img/a.jpg']);
	});

	it('未解析的项单独返回，且不会写进引用数组', () => {
		const { input, unresolved } = applyImagePicks({
			input: {},
			preview: preview(),
			picks: { s1: [createLocalPick('.img/b.jpg', 'b'), createRemotePick(999, 'large', 'x')] },
			current: snapshot(),
			downloaded,
		});
		expect(input.seasons?.[0]?.images).toEqual(['.img/b.jpg']);
		expect(unresolved).toHaveLength(1);
		expect(unresolved[0]!.subjectId).toBe(999);
	});
});

describe('辅助判断', () => {
	it('sameRefs 逐位比较', () => {
		expect(sameRefs(['a', 'b'], ['a', 'b'])).toBe(true);
		expect(sameRefs(['a', 'b'], ['b', 'a'])).toBe(false);
		expect(sameRefs([], [])).toBe(true);
	});

	it('countImagePicks 求和', () => {
		expect(countImagePicks({ series: [createLocalPick('a', '')], s1: [], s2: [createLocalPick('b', '')] })).toBe(2);
	});
});
