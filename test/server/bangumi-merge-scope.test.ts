import { describe, expect, it, vi } from 'vitest';
import type { Series } from '~server/data/series';
import { applyChangeSet, readLocalSeasons } from '~server/src/integrations/bangumi/sync';

/**
 * 合并组的同步范围。
 *
 * 详情页把主系列与成员的季拼在一起展示，同步必须覆盖同一范围：
 * 只处理主系列会让成员的季永远拿不到标题与排序。
 *
 * 这里用鸭子类型的假对象，不碰真实媒体目录。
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
		title: '',
		asEntry: Promise.resolve(false),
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
	seriesId = 'series-1',
	knownRefs: string[] = [],
) {
	const series = {
		// 真实 Series 的字段 getter 都是 Promise，假对象保持同样形状才能抓到漏 await
		title: Promise.resolve(title),
		seasons,
		getSeriesId: () => seriesId,
		getDirectory: () => `E:////库////${title}`,
		// 只有列在 knownRefs 里的引用才「存在于本系列的 .img」
		filterImageRefs: vi.fn(async (refs: string[]) => refs.filter((ref) => knownRefs.includes(ref))),
		updateTitle: vi.fn(async () => {}),
		replaceImages: vi.fn(async () => {}),
		updateDescription: vi.fn(async () => {}),
		updateDate: vi.fn(async () => {}),
		updateStatus: vi.fn(async () => {}),
		updateTypes: vi.fn(async () => {}),
		// 主季指针：假对象同样保持 Promise getter 的形状，`applyChangeSet` 会 await 它
		mainSeasonId: Promise.resolve(''),
		setMainSeason: vi.fn(async () => {}),
		waitDataSave: vi.fn(async () => {}),
	};
	// 归属校验要判断「并入目标是否同系列」，假季需要能反查到所属系列
	for (const season of seasons) {
		season.getSeries = () => series;
	}
	return series;
}

type FakeSeries = ReturnType<typeof fakeSeries>;

function asGroup(list: FakeSeries[]) {
	return list as unknown as Series[];
}

describe('readLocalSeasons', () => {
	it('把主系列与成员的季按顺序拼在一起', async () => {
		const main = fakeSeries('微速前进', [fakeSeason('main-1', '正片', ['m1'])]);
		const member = fakeSeries('微速前行！', [fakeSeason('member-1', '正片', ['x1', 'x2'])], 'series-2');

		const result = await readLocalSeasons(asGroup([main, member]));

		expect(result.map((season) => season.seasonId)).toEqual(['main-1', 'member-1']);
		// 成员季的图片要落回它自己的系列，预览必须带上来源系列
		expect(result.map((season) => season.seriesId)).toEqual(['series-1', 'series-2']);
		expect(result[1]!.seriesPath).toBe('E:////库////微速前行！');
		expect(result.map((season) => season.path)).toEqual(['正片', '微速前行！ / 正片']);
		expect(result[1]!.episodes).toEqual([
			{ id: 'x1', fileName: 'x1.mp4' },
			{ id: 'x2', fileName: 'x2.mp4' },
		]);
	});

	it('主系列自己的季不加来源前缀', async () => {
		const main = fakeSeries('主系列', [fakeSeason('main-1', '第 1 季', ['m1'])]);
		const [season] = await readLocalSeasons(asGroup([main]));
		expect(season!.path).toBe('第 1 季');
	});
});

describe('applyChangeSet 的合并范围', () => {
	it('季来自成员系列时写各自的季，系列自身字段不再写', async () => {
		const mainSeason = fakeSeason('main-1', '正片', ['m1']);
		const memberSeason = fakeSeason('member-1', '正片', ['x1']);
		const main = fakeSeries('主系列', [mainSeason]);
		const member = fakeSeries('成员系列', [memberSeason]);

		const result = await applyChangeSet(asGroup([main, member]), {
			seasons: [
				{
					seasonId: 'member-1',
					title: '第 2 季',
					episodes: [{ episodeId: 'x1', title: '第一话' }],
				},
			],
		});

		// 系列展示字段是主季的投影：同步只写季，不再写主系列自己的标题
		expect(main.updateTitle).not.toHaveBeenCalled();
		expect(member.updateTitle).not.toHaveBeenCalled();
		expect(memberSeason.updateTitle).toHaveBeenCalledWith('第 2 季');
		expect(memberSeason.episodes[0]!.updateTitle).toHaveBeenCalledWith('第一话');
		expect(result.seasons).toEqual([
			{ seasonId: 'member-1', title: true, order: 0, episodes: 1, profile: ['title'], images: 0, entry: false },
		]);
		// 成员的季被写过，保存不能只等主系列
		expect(member.waitDataSave).toHaveBeenCalled();
	});

	it('成员季的图集引用按成员系列校验：主系列的图不能塞给成员季', async () => {
		const memberSeason = fakeSeason('member-1', '正片', ['x1']);
		const main = fakeSeries('主系列', [fakeSeason('main-1', '正片', ['m1'])], 'series-1', ['.img/main.jpg']);
		const member = fakeSeries('成员系列', [memberSeason], 'series-2', ['.img/member.jpg']);

		// 只存在于主系列 .img 的引用：成员季必须整次拒绝（这就是「同步到第三步才报
		// 图片引用不存在或不在该系列的 .img 内」的成因——图被下到了主系列）
		await expect(
			applyChangeSet(asGroup([main, member]), {
				seasons: [{ seasonId: 'member-1', images: ['.img/main.jpg'] }],
			}),
		).rejects.toMatchObject({ body: expect.stringContaining('图片引用不存在') });
		expect(memberSeason.updateImages).not.toHaveBeenCalled();

		// 存在于成员系列 .img 的引用照常写入
		await applyChangeSet(asGroup([main, member]), {
			seasons: [{ seasonId: 'member-1', images: ['.img/member.jpg'] }],
		});
		expect(memberSeason.updateImages).toHaveBeenCalledWith(['.img/member.jpg']);
	});

	it('不属于这个合并组的季仍然拒绝', async () => {
		const main = fakeSeries('主系列', [fakeSeason('main-1', '正片', ['m1'])]);
		// 文案放在 body 上（ApiError 的第二个参数），由响应中间件转成前端提示
		await expect(applyChangeSet(asGroup([main]), { seasons: [{ seasonId: 'ghost' }] })).rejects.toMatchObject({
			body: expect.stringContaining('不属于该系列'),
		});
	});

	it('集类型与标题一起写入，缺省时不改类型', async () => {
		const withKind = fakeSeason('main-1', '正片', ['m1']);
		const withoutKind = fakeSeason('main-2', '正片', ['m2']);
		const main = fakeSeries('主系列', [withKind, withoutKind]);

		await applyChangeSet(asGroup([main]), {
			seasons: [
				{ seasonId: 'main-1', episodes: [{ episodeId: 'm1', title: '第一话', kind: 'special' }] },
				{ seasonId: 'main-2', episodes: [{ episodeId: 'm2', title: '第二话' }] },
			],
		});

		expect(withKind.episodes[0]!.updateTitle).toHaveBeenCalledWith('第一话');
		expect(withKind.episodes[0]!.updateKind).toHaveBeenCalledWith('special');
		// 未传 kind 表示保持当前类型，不能被默认值覆盖
		expect(withoutKind.episodes[0]!.updateKind).not.toHaveBeenCalled();
	});

	it('季资料与独立展示一次提交：资料走 updateProfile，归属走 updateEntry', async () => {
		const season = fakeSeason('main-1', '正片', ['m1']);
		const main = fakeSeries('主系列', [season]);

		const result = await applyChangeSet(asGroup([main]), {
			seasons: [
				{
					seasonId: 'main-1',
					title: '第一季',
					description: '简介',
					date: { year: 2024, month: 4 },
					status: 3,
					types: [1],
					subjectIds: [123],
					asEntry: true,
				},
			],
		});

		// 标题单独走 updateTitle；其余字段一次性提交，避免逐字段写产生中间态
		expect(season.updateProfile).toHaveBeenCalledWith({
			description: '简介',
			date: { year: 2024, month: 4 },
			status: 3,
			types: [1],
			subjectIds: [123],
		});
		expect(season.updateEntry).toHaveBeenCalledWith(true, '');
		expect(result.seasons[0]).toEqual({
			seasonId: 'main-1',
			title: true,
			order: 0,
			episodes: 0,
			profile: ['title', 'description', 'date', 'types', 'status', 'subjectIds'],
			images: 0,
			entry: true,
		});
	});

	it('清空季简介与状态用空值与 0 表达，不能被当成「未提交」', async () => {
		const season = fakeSeason('main-1', '正片', ['m1']);
		const main = fakeSeries('主系列', [season]);

		await applyChangeSet(asGroup([main]), {
			seasons: [{ seasonId: 'main-1', description: '', date: null, status: 0 }],
		});

		expect(season.updateProfile).toHaveBeenCalledWith({ description: '', date: null, status: 0 });
	});

	it('并入目标非法时整次拒绝，且资料字段不能被先写进去', async () => {
		const season = fakeSeason('main-1', '正片', ['m1']);
		const main = fakeSeries('主系列', [season]);

		await expect(
			applyChangeSet(asGroup([main]), {
				seasons: [{ seasonId: 'main-1', description: '不该落盘', asEntry: false, hostSeasonId: 'ghost' }],
			}),
		).rejects.toMatchObject({ body: expect.stringContaining('并入目标') });

		expect(season.updateProfile).not.toHaveBeenCalled();
		expect(season.updateEntry).not.toHaveBeenCalled();
	});

	it('并入目标必须是同系列的独立季', async () => {
		const target = fakeSeason('main-2', '第二季', ['m2']);
		const season = fakeSeason('main-1', '正片', ['m1']);
		const main = fakeSeries('主系列', [season, target]);

		// 目标没独立 → 拒绝
		await expect(
			applyChangeSet(asGroup([main]), {
				seasons: [{ seasonId: 'main-1', asEntry: false, hostSeasonId: 'main-2' }],
			}),
		).rejects.toMatchObject({ body: expect.stringContaining('未独立') });

		// 目标独立后 → 允许
		target.asEntry = Promise.resolve(true);
		await applyChangeSet(asGroup([main]), {
			seasons: [{ seasonId: 'main-1', asEntry: false, hostSeasonId: 'main-2' }],
		});
		expect(season.updateEntry).toHaveBeenCalledWith(false, 'main-2');
	});
});

/**
 * 合并组里每个系列各有自己的一份页头资料（简介/日期/类型/状态由它自己的主季投影）。
 *
 * 只给主系列设主季时，成员同步完单独打开页头仍是空的——看起来就像「同步没生效」。
 * 所以主季按系列分开选、分开写；归属校验也必须落在**那个系列**自己的季上。
 */
describe('成员系列各自的主季', () => {
	it('主系列与成员各写各自的主季', async () => {
		const mainSeason = fakeSeason('main-1', '正片', ['m1']);
		const memberSeason = fakeSeason('member-1', '正片', ['x1']);
		const main = fakeSeries('主系列', [mainSeason], 'series-1');
		const member = fakeSeries('成员系列', [memberSeason], 'series-2');

		const result = await applyChangeSet(asGroup([main, member]), {
			series: { mainSeasonId: 'main-1' },
			memberSeries: [{ seriesId: 'series-2', mainSeasonId: 'member-1' }],
		});

		expect(main.setMainSeason).toHaveBeenCalledWith('main-1');
		expect(member.setMainSeason).toHaveBeenCalledWith('member-1');
		expect(result.series).toEqual(['mainSeasonId', 'memberMainSeasonId']);
	});

	it('成员主季必须是它自己的季：拿主系列的季顶替会被拒', async () => {
		const main = fakeSeries('主系列', [fakeSeason('main-1', '正片', ['m1'])], 'series-1');
		const member = fakeSeries('成员系列', [fakeSeason('member-1', '正片', ['x1'])], 'series-2');

		await expect(
			applyChangeSet(asGroup([main, member]), {
				memberSeries: [{ seriesId: 'series-2', mainSeasonId: 'main-1' }],
			}),
		).rejects.toMatchObject({ body: expect.stringContaining('必须是它自己的季') });
		expect(member.setMainSeason).not.toHaveBeenCalled();
	});

	it('不属于合并组的系列 id 与主系列 id 都拒绝', async () => {
		const main = fakeSeries('主系列', [fakeSeason('main-1', '正片', ['m1'])], 'series-1');
		const member = fakeSeries('成员系列', [fakeSeason('member-1', '正片', ['x1'])], 'series-2');

		await expect(
			applyChangeSet(asGroup([main, member]), {
				memberSeries: [{ seriesId: 'series-9', mainSeasonId: 'member-1' }],
			}),
		).rejects.toMatchObject({ body: expect.stringContaining('不属于该合并组') });

		await expect(
			applyChangeSet(asGroup([main, member]), {
				memberSeries: [{ seriesId: 'series-1', mainSeasonId: 'main-1' }],
			}),
		).rejects.toMatchObject({ body: expect.stringContaining('不要') });
		expect(main.setMainSeason).not.toHaveBeenCalled();
	});

	it('指针没变时不重复写：只有真改过的系列才进结果', async () => {
		const memberSeason = fakeSeason('member-1', '正片', ['x1']);
		const member = fakeSeries('成员系列', [memberSeason], 'series-2');
		// 成员已经指向这一季：再提交同一个值只是白写一次库文件
		member.mainSeasonId = Promise.resolve('member-1');
		const main = fakeSeries('主系列', [fakeSeason('main-1', '正片', ['m1'])], 'series-1');

		const result = await applyChangeSet(asGroup([main, member]), {
			memberSeries: [{ seriesId: 'series-2', mainSeasonId: 'member-1' }],
		});

		expect(member.setMainSeason).not.toHaveBeenCalled();
		expect(result.series).toEqual([]);
	});
});

/**
 * 成员系列自己的标题与封面。
 *
 * 合并组里每个系列是一份独立的库文件与 `.img`；只在主系列那栏给「系列资料」时，
 * 成员在取消合并后连自己的名字与封面都没有——它的系列资料从来没被同步过。
 */
describe('成员系列自己的标题与封面', () => {
	it('标题与封面写进成员自己的库文件，并各自记一项结果', async () => {
		const main = fakeSeries('主系列', [fakeSeason('main-1', '正片', ['m1'])], 'series-1', ['.img/a.jpg']);
		const member = fakeSeries('成员系列', [fakeSeason('member-1', '正片', ['x1'])], 'series-2', ['.img/b.jpg']);

		const result = await applyChangeSet(asGroup([main, member]), {
			series: { title: '主系列名', images: ['.img/a.jpg'] },
			memberSeries: [{ seriesId: 'series-2', title: '成员系列名', images: ['.img/b.jpg'] }],
		});

		expect(member.updateTitle).toHaveBeenCalledWith('成员系列名');
		expect(member.replaceImages).toHaveBeenCalledWith(['.img/b.jpg']);
		expect(main.updateTitle).toHaveBeenCalledWith('主系列名');
		expect(main.replaceImages).toHaveBeenCalledWith(['.img/a.jpg']);
		expect(result.series).toEqual(['title', 'images', 'memberTitle', 'memberImages']);
	});

	it('成员封面必须是成员自己 .img 里的引用：拿主系列的图顶替会被拒', async () => {
		const main = fakeSeries('主系列', [fakeSeason('main-1', '正片', ['m1'])], 'series-1', ['.img/a.jpg']);
		const member = fakeSeries('成员系列', [fakeSeason('member-1', '正片', ['x1'])], 'series-2', ['.img/b.jpg']);

		await expect(
			applyChangeSet(asGroup([main, member]), {
				memberSeries: [{ seriesId: 'series-2', images: ['.img/a.jpg'] }],
			}),
		).rejects.toMatchObject({ body: expect.stringContaining('不存在的引用') });
		expect(member.replaceImages).not.toHaveBeenCalled();
	});

	it('只有标题时也照样能写：三个字段互相独立', async () => {
		const main = fakeSeries('主系列', [fakeSeason('main-1', '正片', ['m1'])], 'series-1');
		const member = fakeSeries('成员系列', [fakeSeason('member-1', '正片', ['x1'])], 'series-2', ['.img/b.jpg']);

		const result = await applyChangeSet(asGroup([main, member]), {
			memberSeries: [{ seriesId: 'series-2', title: '只有标题' }],
		});

		expect(member.updateTitle).toHaveBeenCalledWith('只有标题');
		expect(member.replaceImages).not.toHaveBeenCalled();
		expect(member.setMainSeason).not.toHaveBeenCalled();
		expect(result.series).toEqual(['memberTitle']);
	});
});
