import { describe, expect, it, vi } from 'vitest';
import type { Series } from '~server/data/series';
import type { PreviewResult } from '~server/src/integrations/bangumi/sync';
import { applyChangeSet, pickSeasonPreview, readSeasonInput } from '~server/src/integrations/bangumi/sync';
import {
	bangumiApplySchema,
	seasonBangumiApplySchema,
	seasonBangumiMatchSchema,
	seasonBangumiPreviewSchema,
} from '~server/src/schema/bangumi-sync';

/**
 * 季级同步的编排范围。
 *
 * 季详情页只处理一个季：本地输入只有一个季、预览只返回这一季、写入只写这一季。
 * 这里用鸭子类型的假对象，不碰真实媒体目录，也不出网。
 */

function fakeEpisode(id: string) {
	return {
		id,
		title: '',
		getEpisodeName: () => `${id}.mp4`,
		updateTitle: vi.fn(async () => {}),
		updateKind: vi.fn(async () => {}),
	};
}

function fakeSeason(id: string, name: string, episodeIds: string[]) {
	return {
		id,
		title: Promise.resolve(''),
		asEntry: Promise.resolve(true),
		episodes: episodeIds.map((episodeId) => fakeEpisode(episodeId)),
		getSeasonName: () => name,
		getSeries: () => null as unknown,
		updateTitle: vi.fn(async () => {}),
		updateProfile: vi.fn(async () => {}),
		updateEntry: vi.fn(async () => {}),
		updateImages: vi.fn(async () => {}),
		rewriteEpisodeOrder: vi.fn(async () => {}),
	};
}

function fakeSeries(
	title: string,
	seasons: ReturnType<typeof fakeSeason>[],
	knownRefs: string[] = [],
	seriesId = 'series-1',
) {
	const series = {
		title: Promise.resolve(title),
		seasons,
		// 季图集的引用相对所属系列：预览要把 id 与目录带出去，前端才知道图该落到哪
		getSeriesId: () => seriesId,
		getDirectory: () => 'E:////库////某动画',
		// 只有列在 knownRefs 里的引用才「存在于 .img」：校验与写入都走这一个口子
		filterImageRefs: vi.fn(async (refs: string[]) => refs.filter((ref) => knownRefs.includes(ref))),
		replaceImages: vi.fn(async () => {}),
		updateTitle: vi.fn(async () => {}),
		updateDescription: vi.fn(async () => {}),
		updateDate: vi.fn(async () => {}),
		updateStatus: vi.fn(async () => {}),
		updateTypes: vi.fn(async () => {}),
		// 主季指针：假对象同样保持 Promise getter 的形状，`applyChangeSet` 会 await 它
		mainSeasonId: Promise.resolve(''),
		setMainSeason: vi.fn(async () => {}),
		waitDataSave: vi.fn(async () => {}),
	};
	for (const season of seasons) {
		season.getSeries = () => series;
	}
	return series;
}

function asSeries(series: ReturnType<typeof fakeSeries>) {
	return series as unknown as Series;
}

function asSeason(season: ReturnType<typeof fakeSeason>) {
	return season as unknown as Parameters<typeof readSeasonInput>[0];
}

describe('季级同步的本地输入', () => {
	it('只读一个季，且路径不带系列前缀', async () => {
		const own = fakeSeason('season-2', '第 2 季', ['e1', 'e2']);
		const series = fakeSeries('某动画', [own, fakeSeason('season-3', 'OVA', ['o1'])]);

		const input = await readSeasonInput(asSeason(own));

		expect(input).toEqual({
			seasonId: 'season-2',
			seriesId: 'series-1',
			seriesTitle: '某动画',
			seriesPath: 'E:////库////某动画',
			// 该系列当前的主季：确认页每个系列各选各的，季级同步也要能读到
			seriesMainSeasonId: '',
			path: '第 2 季',
			title: '',
			episodes: [
				{ id: 'e1', fileName: 'e1.mp4' },
				{ id: 'e2', fileName: 'e2.mp4' },
			],
		});
		// 季级同步不该把同系列的其它季带进来
		expect(input.seasonId).not.toBe('season-3');
		expect(series.seasons).toHaveLength(2);
	});
});

describe('季级预览的返回形状', () => {
	const season = {
		seasonId: 'season-2',
		seriesId: 'series-1',
		seriesTitle: '某动画',
		seriesPath: 'E:////库////某动画',
		seriesMainSeasonId: '',
		path: '第 2 季',
		fromTitle: '',
		title: '第二季',
		alignment: 'rule' as const,
		episodes: [],
		missing: [],
		notes: [],
		warnings: [],
		subjectIds: [12345],
		profile: {
			title: '第二季',
			description: '',
			date: null,
			status: 0,
			types: [],
			typesMatched: [],
			typesUnmatched: [],
		},
	};
	const subject = {
		platform: 'TV',
		date: '2026-01-01',
		eps: 1,
		totalEpisodes: 1,
		tags: [],
		metaTags: [],
		summary: '',
		episodes: [],
	};
	const result: PreviewResult = {
		seriesId: 'series-1',
		seasons: [season],
		subjects: [
			{
				subjectId: 12345,
				name: '某动画 2',
				nameCn: '某动画 第二季',
				images: { large: 'https://lain.bgm.tv/a.jpg' },
				...subject,
			},
			{ subjectId: 999, name: '别的季', nameCn: '', images: {}, ...subject },
		],
		subjectRequests: [
			{
				subjectId: 12345,
				ok: true,
				detail: { id: 12345, name: '某动画 2', name_cn: '某动画 第二季' },
				episodes: [
					{
						id: 1,
						subject_id: 12345,
						type: 0,
						sort: 1,
						ep: 1,
						name: '',
						name_cn: '第1话',
						airdate: '',
						duration: '',
					},
				],
			},
		],
		warnings: ['顶层告警'],
	};

	it('只取这一季，不返回系列段', () => {
		const picked = pickSeasonPreview(result, 'season-2');
		expect(picked.seasonId).toBe('season-2');
		expect(picked.season.title).toBe('第二季');
		expect(picked.warnings).toEqual(['顶层告警']);
		// 季级同步不写系列字段，返回里也不该出现 `series`
		expect('series' in picked).toBe(false);
		// 图片选择器只该看到这一季的条目，不能把同系列的其它条目带进来
		expect(picked.subjects.map((subject) => subject.subjectId)).toEqual([12345]);
		// 季级预览同样带出请求过的条目原始数据，供请求数据面板核对
		expect(picked.subjectRequests.map((request) => request.subjectId)).toEqual([12345]);
	});

	it('季不在预览结果里时明确报错', () => {
		// 文案在 `body` 上（与编排层其它 ApiError 一致），由响应中间件转成前端提示
		expect(() => pickSeasonPreview(result, 'season-x')).toThrowError(
			expect.objectContaining({ body: expect.stringContaining('预览结果里没有季') }),
		);
	});
});

describe('季级写入的范围', () => {
	it('写季资料、归属与排序，不碰系列字段', async () => {
		const own = fakeSeason('season-2', '第 2 季', ['e1', 'e2']);
		const series = fakeSeries('某动画', [own]);

		const applied = await applyChangeSet([asSeries(series)], {
			seasons: [
				{
					seasonId: 'season-2',
					title: '第二季',
					description: '简介',
					date: { year: 2025, month: 10 },
					types: [1],
					status: 3,
					subjectIds: [12345],
					asEntry: true,
					order: ['e2', 'e1'],
					episodes: [{ episodeId: 'e1', title: '第一集' }],
				},
			],
		});

		expect(own.updateTitle).toHaveBeenCalledWith('第二季');
		expect(own.updateProfile).toHaveBeenCalledWith({
			description: '简介',
			date: { year: 2025, month: 10 },
			types: [1],
			status: 3,
			subjectIds: [12345],
		});
		expect(own.updateEntry).toHaveBeenCalledWith(true, '');
		expect(own.rewriteEpisodeOrder).toHaveBeenCalledWith(['e2', 'e1']);
		expect(own.episodes[0]!.updateTitle).toHaveBeenCalledWith('第一集');
		// 季级写入的请求体里没有 `series` 段，系列字段一律不动
		expect(series.updateTitle).not.toHaveBeenCalled();
		expect(series.updateStatus).not.toHaveBeenCalled();
		expect(series.updateTypes).not.toHaveBeenCalled();
		expect(series.waitDataSave).toHaveBeenCalled();
		// 标题也走 `profile`：季标题的空值语义与其它资料字段不同（空串回落目录名），
		// 因此它单独调 `updateTitle()`，记录在同一个字段列表里
		expect(applied.seasons[0]!.profile).toEqual(['title', 'description', 'date', 'types', 'status', 'subjectIds']);
	});

	it('集不属于该季时整次拒绝，一个字段都不写', async () => {
		const own = fakeSeason('season-2', '第 2 季', ['e1']);
		const series = fakeSeries('某动画', [own]);

		await expect(
			applyChangeSet([asSeries(series)], {
				seasons: [{ seasonId: 'season-2', title: '第二季', order: ['e1', 'e9'] }],
			}),
		).rejects.toMatchObject({ body: expect.stringContaining('排序数组必须包含该季全部') });
		expect(own.updateTitle).not.toHaveBeenCalled();
	});
});

describe('季级同步的参数模式', () => {
	it('apply 的请求体是平铺的一个季', () => {
		expect(seasonBangumiApplySchema.safeParse({ seasonId: 'a', title: ' 第二季 ' }).data).toEqual({
			seasonId: 'a',
			title: '第二季',
		});
		// 系列级的包装形状不该被接受：混淆会把「季」当成「系列」静默放过
		expect(seasonBangumiApplySchema.safeParse({ seasons: [{ seasonId: 'a' }] }).success).toBe(false);
		expect(seasonBangumiApplySchema.safeParse({ seasonId: 'a', status: 1 }).success).toBe(false);
	});

	it('match 允许空体，内容只有提示与页数', () => {
		expect(seasonBangumiMatchSchema.safeParse(null).success).toBe(true);
		expect(seasonBangumiMatchSchema.safeParse({ searchPages: 2 }).success).toBe(true);
		// 多余的字段（系列级的成员关键词）被丢弃：季级没有「成员」这个概念
		expect(seasonBangumiMatchSchema.safeParse({ memberKeywords: ['x'] }).data).toEqual({});
	});

	it('图集有张数上限：每项都要 stat 磁盘，没有上限就成了探测入口', () => {
		const images = Array.from({ length: 31 }, (_, index) => `.img/${index}.jpg`);
		expect(seasonBangumiApplySchema.safeParse({ seasonId: 'a', images: images.slice(0, 30) }).success).toBe(true);
		expect(seasonBangumiApplySchema.safeParse({ seasonId: 'a', images }).success).toBe(false);
	});

	it('系列级必须显式声明 images：未声明的字段会被 Validate 静默丢弃', () => {
		const parsed = bangumiApplySchema.safeParse({ series: { images: ['.img/a.jpg'] } });
		expect(parsed.success).toBe(true);
		expect(parsed.success && parsed.data.series?.images).toEqual(['.img/a.jpg']);
	});

	it('preview 每季最多三个条目', () => {
		expect(seasonBangumiPreviewSchema.safeParse({ subjectIds: [1, 2, 3] }).success).toBe(true);
		expect(seasonBangumiPreviewSchema.safeParse({ subjectIds: [1, 2, 3, 4] }).success).toBe(false);
		expect(seasonBangumiPreviewSchema.safeParse({ subjectIds: [0] }).success).toBe(false);
		expect(seasonBangumiPreviewSchema.safeParse({}).success).toBe(false);
	});
});

describe('同步写入图集', () => {
	it('季图集按提交顺序写入，结果是覆盖后的张数', async () => {
		const own = fakeSeason('season-2', '第 2 季', ['e1']);
		const series = fakeSeries('某动画', [own], ['.img/a.jpg', '.img/b.jpg']);

		const applied = await applyChangeSet([asSeries(series)], {
			seasons: [{ seasonId: 'season-2', images: ['.img/b.jpg', '.img/a.jpg'] }],
		});

		// 顺序即最终展示顺序，服务端不做「按名字排序」这类自作主张
		expect(own.updateImages).toHaveBeenCalledWith(['.img/b.jpg', '.img/a.jpg']);
		expect(applied.seasons[0]!.images).toBe(2);
	});

	it('空数组表示解绑，是合法提交', async () => {
		const own = fakeSeason('season-2', '第 2 季', ['e1']);
		const series = fakeSeries('某动画', [own]);

		await applyChangeSet([asSeries(series)], { seasons: [{ seasonId: 'season-2', images: [] }] });

		expect(own.updateImages).toHaveBeenCalledWith([]);
	});

	it('图片引用不存在时整次拒绝，连资料都不写', async () => {
		const own = fakeSeason('season-2', '第 2 季', ['e1']);
		const series = fakeSeries('某动画', [own], ['.img/a.jpg']);

		await expect(
			applyChangeSet([asSeries(series)], {
				seasons: [{ seasonId: 'season-2', title: '第二季', images: ['.img/a.jpg', '.img/missing.jpg'] }],
			}),
		).rejects.toMatchObject({ body: expect.stringContaining('图片引用不存在') });
		// 校验在任何写入之前完成：否则会留下「资料改了、图集没改」的半套状态
		expect(own.updateTitle).not.toHaveBeenCalled();
		expect(own.updateImages).not.toHaveBeenCalled();
	});

	it('系列主节点图集单独覆盖，与季图集互不影响', async () => {
		const own = fakeSeason('season-2', '第 2 季', ['e1']);
		const series = fakeSeries('某动画', [own], ['.img/a.jpg']);

		const applied = await applyChangeSet([asSeries(series)], {
			series: { images: ['.img/a.jpg'] },
			seasons: [{ seasonId: 'season-2', images: ['.img/a.jpg'] }],
		});

		expect(series.replaceImages).toHaveBeenCalledWith(['.img/a.jpg']);
		expect(own.updateImages).toHaveBeenCalledWith(['.img/a.jpg']);
		expect(applied.series).toContain('images');
	});

	it('主节点图集引用不存在时同样整次拒绝', async () => {
		const own = fakeSeason('season-2', '第 2 季', ['e1']);
		const series = fakeSeries('某动画', [own], []);

		await expect(
			applyChangeSet([asSeries(series)], { series: { images: ['.img/missing.jpg'] } }),
		).rejects.toMatchObject({ body: expect.stringContaining('系列图集存在不存在的图片引用') });
		expect(series.replaceImages).not.toHaveBeenCalled();
	});
});
