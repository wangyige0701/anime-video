import { describe, expect, it } from 'vitest';
import type { BangumiApplyInput, BangumiPreviewResult } from '@/@types/bangumi-sync';
import type { BangumiCurrentSnapshot } from '@/utils/bangumiSync';
import {
	albumRefOf,
	appendUniqueImagePicks,
	applyImagePicks,
	collectDownloadGroups,
	countChangedImagePicks,
	createLocalPick,
	createRemotePick,
	imageSubjectsForNode,
	mapDownloadResults,
	picksFromAlbum,
	prefillImagePicks,
	remotePicksOf,
	remoteGroupsForSize,
	resolvePicks,
	SERIES_IMAGE_NODE,
	sameRefs,
	isSeriesImageNode,
	seriesIdOfImageNode,
	seriesImageNode,
	splitDownloadGroups,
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
				seriesId: 'series-1',
				seriesTitle: '某动画',
				seriesPath: 'E:////库////某动画',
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

describe('节点可选的 Bangumi 封面', () => {
	it('系列节点只汇集自己所属季的条目，成员系列之间不串图', () => {
		const data = preview();
		data.seasons.push({ ...data.seasons[0]!, seasonId: 's2', subjectIds: [456] });
		data.seasons.push({ ...data.seasons[0]!, seasonId: 'member-season', seriesId: 'series-2', subjectIds: [789] });
		data.subjects.push({ subjectId: 789, name: '成员季', nameCn: '', images: {} });
		expect(imageSubjectsForNode(data, SERIES_IMAGE_NODE, 'series-1').map((item) => item.subjectId)).toEqual([
			123, 456,
		]);
		expect(imageSubjectsForNode(data, 'series:series-2', 'series-1').map((item) => item.subjectId)).toEqual([789]);
		expect(imageSubjectsForNode(data, 'member-season', 'series-1').map((item) => item.subjectId)).toEqual([789]);
	});

	it('没有归属季或预览时不提供其它系列的图片', () => {
		const data = preview();
		expect(imageSubjectsForNode(data, 'series:series-2', 'series-1')).toEqual([]);
		expect(imageSubjectsForNode(data, 'missing-season', 'series-1')).toEqual([]);
		expect(imageSubjectsForNode(null, SERIES_IMAGE_NODE, 'series-1')).toEqual([]);
	});
});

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
	const sameSeries = () => 'series-1';

	it('同一系列按尺寸分组：每组只带真正选了这一档的条目', () => {
		const picks = {
			s1: [createRemotePick(1, 'large', 'l'), createRemotePick(1, 'large', 'l2')],
			s2: [createRemotePick(2, 'common', 'c'), createLocalPick('.img/a.jpg', 'a')],
		};
		// 合并成一个 subjectIds × sizes 的请求会下载 4 张，其中 2 张没人引用
		expect(collectDownloadGroups(picks, sameSeries)).toEqual([
			{ seriesId: 'series-1', size: 'large', subjectIds: [1] },
			{ seriesId: 'series-1', size: 'common', subjectIds: [2] },
		]);
	});

	it('同一张外部图被主节点与季节点同时选中时只下一次', () => {
		// 用户的要求：绑定的就是一张图，不能落下两份
		const pick = createRemotePick(123, 'large', 'l');
		const groups = collectDownloadGroups({ series: [pick], s1: [pick] }, sameSeries);
		expect(groups).toEqual([{ seriesId: 'series-1', size: 'large', subjectIds: [123] }]);
	});

	it('不同系列各分一组：成员季的文件必须落在它自己的 .img', () => {
		const pick = createRemotePick(123, 'large', 'l');
		const groups = collectDownloadGroups({ series: [pick], s1: [pick] }, (node) =>
			node === 's1' ? 'series-2' : 'series-1',
		);
		expect(groups).toEqual([
			{ seriesId: 'series-1', size: 'large', subjectIds: [123] },
			{ seriesId: 'series-2', size: 'large', subjectIds: [123] },
		]);
	});

	it('没有任何远程项时没有分组，调用方据此跳过下载', () => {
		expect(collectDownloadGroups({ s1: [createLocalPick('.img/a.jpg', 'a')] }, sameSeries)).toEqual([]);
	});

	it('同系列同规格超过十个条目时分批提交，不能触发服务端上限', () => {
		const ids = Array.from({ length: 23 }, (_, index) => index + 1);
		expect(splitDownloadGroups([{ seriesId: 'series-1', size: 'large', subjectIds: ids }])).toEqual([
			{ seriesId: 'series-1', size: 'large', subjectIds: ids.slice(0, 10) },
			{ seriesId: 'series-1', size: 'large', subjectIds: ids.slice(10, 20) },
			{ seriesId: 'series-1', size: 'large', subjectIds: ids.slice(20) },
		]);
		expect(splitDownloadGroups([])).toEqual([]);
	});
});

describe('图片规格批量选择', () => {
	it('只展示当前规格有图的条目，没有该规格时显示空列表', () => {
		const subjects = [
			{ subjectId: 1, name: '甲', nameCn: '', images: { large: 'large.jpg' } },
			{ subjectId: 2, name: '乙', nameCn: '', images: { small: 'small.jpg' } },
		];
		expect(remoteGroupsForSize(subjects, 'large').map((group) => group.subject.subjectId)).toEqual([1]);
		expect(remoteGroupsForSize(subjects, 'common')).toEqual([]);
	});
	it('全选仅追加未选项，保留现有封面顺序；空候选不改变内容', () => {
		const first = createRemotePick(1, 'large', 'one');
		const second = createRemotePick(2, 'large', 'two');
		expect(appendUniqueImagePicks([first], [first, second, second])).toEqual([first, second]);
		expect(appendUniqueImagePicks([first], [])).toEqual([first]);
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

	it('优先用服务端 refs 映射：哈希文件名无法靠前缀反推', () => {
		const mapping = mapDownloadResults({
			created: ['.img/c414cd0e204de974.png'],
			skipped: [],
			refs: [{ subjectId: 123, size: 'large', reference: '.img/c414cd0e204de974.png' }],
		});
		expect(mapping.get('bgm:123:large')).toBe('.img/c414cd0e204de974.png');
	});

	it('解析不到引用的项记为未解析，提交时跳过', () => {
		const picks = [createRemotePick(123, 'large', 'l'), createRemotePick(123, 'common', 'c')];
		const resolved = resolvePicks(picks, mapDownloadResults({ created: ['.img/bgm-123-large.jpg'], skipped: [] }));
		expect(resolved.refs).toEqual(['.img/bgm-123-large.jpg']);
		expect(resolved.unresolved.map((pick) => pick.key)).toEqual(['bgm:123:common']);
	});
});

describe('选择合并进提交', () => {
	const seriesIdOf = () => 'series-1';
	// 下载结果按系列存：同一「条目 + 尺寸」在不同系列各下一次，引用同名但只在各自 .img 里
	const downloaded = new Map([
		['series-1', mapDownloadResults({ created: ['.img/bgm-123-large.jpg'], skipped: [] })],
	]);

	it('只有图片变化时也会补出这一项', () => {
		const { input } = applyImagePicks({
			input: {},
			preview: preview(),
			picks: { s1: [createLocalPick('.img/b.jpg', 'b')] },
			current: snapshot(),
			downloaded,
			seriesIdOf,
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
			seriesIdOf,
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
			seriesIdOf,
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
			seriesIdOf,
		});
		expect(input.seasons?.[0]?.images).toEqual(['.img/b.jpg']);
		expect(unresolved).toHaveLength(1);
		expect(unresolved[0]!.subjectId).toBe(999);
	});
});

describe('引用归一', () => {
	it('绝对路径与 `.img/` 引用按文件名判等', () => {
		// 提交用引用、DTO 给绝对路径：逐字符比会永远不相等，于是「没改也每次覆盖」
		expect(sameRefs(['.img/a.jpg'], [String.raw`E://库//某动画//.img//a.jpg`])).toBe(true);
		expect(sameRefs(['.img/a.jpg', '.img/b.jpg'], ['.img/b.jpg', '.img/a.jpg'])).toBe(false);
		expect(sameRefs([], [])).toBe(true);
	});

	it('albumRefOf 取文件名并补 `.img/`，空串返回 null', () => {
		expect(albumRefOf(String.raw`E://库//某动画//.img//a.jpg`)).toBe('.img/a.jpg');
		expect(albumRefOf('.img/b.webp')).toBe('.img/b.webp');
		expect(albumRefOf('')).toBeNull();
	});
});

describe('用当前图集预填选择', () => {
	it('绝对路径转成可提交的引用，顺序保持', () => {
		const picks = picksFromAlbum([String.raw`E://库//.img//a.jpg`, String.raw`E://库//.img//b.jpg`]);
		expect(picks.map((pick) => pick.ref)).toEqual(['.img/a.jpg', '.img/b.jpg']);
		expect(picks[0]!.source).toBe('local');
	});

	it('只补没初始化过的节点，用户改过的不动', () => {
		const kept = [createLocalPick('.img/x.jpg', 'x')];
		const next = prefillImagePicks([SERIES_IMAGE_NODE, 's1'], snapshot(), { s1: kept });
		expect(next.s1).toBe(kept);
		expect(next[SERIES_IMAGE_NODE]!.map((pick) => pick.ref)).toEqual(['.img/a.jpg']);
	});

	it('与当前一致时不算写入项', () => {
		expect(countChangedImagePicks({ s1: picksFromAlbum(['.img/a.jpg']) }, snapshot())).toBe(0);
	});

	it('顺序变了、或含远程图时按选择张数计入', () => {
		expect(
			countChangedImagePicks(
				{ s1: [createLocalPick('.img/a.jpg', 'a'), createLocalPick('.img/b.jpg', 'b')] },
				snapshot(),
			),
		).toBe(2);
		expect(countChangedImagePicks({ s1: [createRemotePick(123, 'large', 'l')] }, snapshot())).toBe(1);
	});
});

describe('提交不污染来源对象', () => {
	const seriesIdOf = () => 'series-1';

	it('原地改写会让页脚把图片算两遍', () => {
		const source: BangumiApplyInput = { seasons: [{ seasonId: 's1' }] };
		applyImagePicks({
			input: source,
			preview: preview(),
			picks: { s1: [createLocalPick('.img/b.jpg', 'b')] },
			current: snapshot(),
			downloaded: new Map(),
			seriesIdOf,
		});
		// 传入的对象保持原样，图片只写进返回的那份
		expect(source.seasons).toEqual([{ seasonId: 's1' }]);
	});
});

/**
 * 成员系列自己的主节点。
 *
 * 合并组里每个系列是一份独立的 `.img`；只用一个 `series` 键时，成员的封面只能写进
 * 主系列，取消合并后它自己没有封面。节点键按系列区分后，预填、下载分组、提交都落到
 * 各自的系列上。
 */
describe('成员系列自己的主节点', () => {
	function mergedSnapshot(): BangumiCurrentSnapshot {
		return {
			...snapshot(),
			members: [{ seriesId: 'series-2', title: '成员系列', images: [String.raw`E:///库///成员///.img///m.jpg`] }],
		};
	}
	/** 节点键 → 系列：主系列节点没有 id，用调用方的主系列 id */
	const seriesIdOf = (nodeKey: string) => seriesIdOfImageNode(nodeKey) || 'series-1';
	const downloaded = new Map([['series-2', mapDownloadResults({ created: ['.img/bgm-9-large.jpg'], skipped: [] })]]);

	it('键按系列区分：主系列沿用固定值，成员带自己的 id', () => {
		expect(seriesImageNode('series-1', 'series-1')).toBe(SERIES_IMAGE_NODE);
		expect(seriesImageNode('series-2', 'series-1')).toBe('series:series-2');
		expect(seriesIdOfImageNode('series:series-2')).toBe('series-2');
		expect(seriesIdOfImageNode(SERIES_IMAGE_NODE)).toBe('');
		expect(isSeriesImageNode('series:series-2')).toBe(true);
		// 季节点不能被当成系列节点：两者的图集写入位置完全不同
		expect(isSeriesImageNode('s1')).toBe(false);
	});

	it('预填用成员自己的当前图集，不是主系列的', () => {
		const next = prefillImagePicks(['series:series-2'], mergedSnapshot(), {});
		expect(next['series:series-2']!.map((pick) => pick.ref)).toEqual(['.img/m.jpg']);
	});

	it('成员的封面变化写进 memberSeries，不动主系列', () => {
		const { input } = applyImagePicks({
			input: { series: { title: '主系列名' } },
			preview: preview(),
			picks: { 'series:series-2': [createLocalPick('.img/n.jpg', 'n')] },
			current: mergedSnapshot(),
			downloaded,
			seriesIdOf,
		});
		expect(input.series).toEqual({ title: '主系列名' });
		expect(input.memberSeries).toEqual([{ seriesId: 'series-2', images: ['.img/n.jpg'] }]);
	});

	it('与成员当前图集一致时不上报；已有成员条目只补 images', () => {
		const same = applyImagePicks({
			input: {},
			preview: preview(),
			picks: { 'series:series-2': picksFromAlbum([String.raw`E:///库///成员///.img///m.jpg`]) },
			current: mergedSnapshot(),
			downloaded,
			seriesIdOf,
		});
		expect(same.input.memberSeries).toBeUndefined();

		const merged = applyImagePicks({
			input: { memberSeries: [{ seriesId: 'series-2', mainSeasonId: 'member-1' }] },
			preview: preview(),
			picks: { 'series:series-2': [createLocalPick('.img/n.jpg', 'n')] },
			current: mergedSnapshot(),
			downloaded,
			seriesIdOf,
		});
		// 主季那一项不能被图集覆盖掉：同一条目合并字段，不是各写一条
		expect(merged.input.memberSeries).toEqual([
			{ seriesId: 'series-2', mainSeasonId: 'member-1', images: ['.img/n.jpg'] },
		]);
	});

	it('远程图按成员系列分组下载，引用也按成员系列查', () => {
		const groups = collectDownloadGroups({ 'series:series-2': [createRemotePick(9, 'large', 'l')] }, seriesIdOf);
		expect(groups).toEqual([{ seriesId: 'series-2', size: 'large', subjectIds: [9] }]);

		const { input } = applyImagePicks({
			input: {},
			preview: preview(),
			picks: { 'series:series-2': [createRemotePick(9, 'large', 'l')] },
			current: mergedSnapshot(),
			downloaded,
			seriesIdOf,
		});
		expect(input.memberSeries).toEqual([{ seriesId: 'series-2', images: ['.img/bgm-9-large.jpg'] }]);
	});

	it('成员封面的变化计入写入张数', () => {
		expect(countChangedImagePicks({ 'series:series-2': picksFromAlbum(['.img/m.jpg']) }, mergedSnapshot())).toBe(0);
		expect(
			countChangedImagePicks({ 'series:series-2': [createLocalPick('.img/n.jpg', 'n')] }, mergedSnapshot()),
		).toBe(1);
	});
});
