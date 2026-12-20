import { describe, expect, it } from 'vitest';
import {
	buildKeywords,
	buildOfficial,
	buildSeasonPreview,
	deriveStatus,
	normalizeCandidates,
	normalizeHint,
	normalizeSeasonTitle,
	orderSubjects,
	parseDate,
	stripSummary,
	summarizeSeason,
	validateOrder,
} from '~server/src/integrations/bangumi/sync';
import type { LocalSeasonInput } from '~server/src/integrations/bangumi/sync';
import { collectOfficialEpisodes } from '~server/src/integrations/bangumi/align';
import type { BangumiEpisode } from '~server/src/integrations/bangumi/types';

function episode(overrides: Partial<BangumiEpisode> & { id: number }): BangumiEpisode {
	return {
		subject_id: 1,
		type: 0,
		sort: overrides.id,
		ep: overrides.id,
		name: '',
		name_cn: '',
		airdate: '',
		duration: '',
		...overrides,
	};
}

const official = collectOfficialEpisodes([
	{
		subjectId: 111,
		partIndex: 0,
		episodes: [
			episode({ id: 1, sort: 0, ep: 1, name_cn: '第0话' }),
			episode({ id: 2, sort: 1, ep: 2, name_cn: '第1话' }),
			episode({ id: 3, sort: 2, ep: 3, name_cn: '第2话' }),
			episode({ id: 4, type: 1, sort: 3, ep: 0, name_cn: 'SP' }),
			episode({ id: 5, type: 4, sort: 0, ep: 0, name: 'PV' }),
		],
	},
]);

function localSeason(files: string[]): LocalSeasonInput {
	return {
		seasonId: 'season-1',
		seriesId: 'series-1',
		seriesTitle: '某动画',
		seriesPath: 'E:////库////某动画',
		seriesMainSeasonId: '',
		path: '第2季',
		title: '第二季',
		episodes: files.map((fileName, index) => ({ id: `ep-${index + 1}`, fileName })),
	};
}

describe('描述与日期解析', () => {
	it('去掉 Bangumi 的 url 标记与分隔线', () => {
		const summary = '[url=https://bgm.tv]来源[/url]\n\n正文第一段\n---\n正文第二段';
		expect(stripSummary(summary)).toBe('来源\n正文第一段\n正文第二段');
	});

	it('空描述返回空串', () => {
		expect(stripSummary(void 0)).toBe('');
		expect(stripSummary('   ')).toBe('');
	});

	it('日期解析为年月', () => {
		expect(parseDate('2021-01-10')).toEqual([2021, 1]);
		expect(parseDate('2024-12')).toEqual([2024, 12]);
	});

	it('无法解析或月份越界时返回 null', () => {
		expect(parseDate(void 0)).toBeNull();
		expect(parseDate('未定档')).toBeNull();
		expect(parseDate('2024-13-01')).toBeNull();
	});
});

describe('状态推导', () => {
	const today = new Date('2026-11-27T00:00:00Z');

	it('全部已播出为已完结', () => {
		const result = deriveStatus(
			[episode({ id: 1, airdate: '2026-01-01' }), episode({ id: 2, airdate: '2026-03-01' })],
			today,
		);
		expect(result.status).toBe(3);
	});

	it('仍有未播出为连载中', () => {
		const result = deriveStatus(
			[episode({ id: 1, airdate: '2026-01-01' }), episode({ id: 2, airdate: '2027-01-01' })],
			today,
		);
		expect(result.status).toBe(2);
	});

	it('首播在未来为未放送', () => {
		const result = deriveStatus([episode({ id: 1, airdate: '2027-01-01' })], today);
		expect(result.status).toBe(4);
	});

	it('没有日期时返回未设置，不猜状态', () => {
		expect(deriveStatus([episode({ id: 1 })], today).status).toBe(0);
	});
});

describe('季摘要', () => {
	it('统计文件数与无编号文件数，样例取首两个与末一个', () => {
		const summary = summarizeSeason(localSeason(['02.mp4', '00-特别篇.mp4', '01.mp4', 'SP.mp4']), 's1');
		expect(summary.fileCount).toBe(4);
		expect(summary.specialCount).toBe(1);
		expect(summary.sampleFiles).toEqual(['00-特别篇.mp4', '01.mp4', 'SP.mp4']);
		expect(summary.relativePath).toBe('第2季');
	});
});

describe('单季预览', () => {
	it('规则命中时按文件名顺序编号，官方标题生效', () => {
		const preview = buildSeasonPreview(localSeason(['00.mp4', '01.mp4', '02.mp4']), official);
		expect(preview.alignment).toBe('rule');
		expect(preview.episodes.map((item) => [item.position, item.kind, item.title])).toEqual([
			[1, 'main', '第0话'],
			[2, 'main', '第1话'],
			[3, 'main', '第2话'],
		]);
	});

	it('文件名带特别篇标记时不下结论，保留其余可确证的文件', () => {
		const preview = buildSeasonPreview(localSeason(['00-特别篇.mp4', '01.mp4', '02.mp4', 'SP.mp4']), official);
		expect(preview.alignment).toBe('partial');
		// 00-特别篇 与 SP 的编号不足以确证归属，留空等 AI 或人工；01/02 仍然确定
		expect(preview.episodes.filter((item) => item.kind === 'unmatched').map((item) => item.fileName)).toEqual([
			'00-特别篇.mp4',
			'SP.mp4',
		]);
		expect(preview.episodes.find((item) => item.fileName === '01.mp4')!.kind).toBe('main');
		expect(preview.notes.some((note) => note.includes('特别篇标记'))).toBe(true);
	});

	it('对不上的文件排在正片之后，即使它以前被写过集号', () => {
		// EXTRA 没有编号也没有特别篇标记，规则无法归属；它的旧集号 1.5 不该再把它插在正片中间
		const input: LocalSeasonInput = {
			seasonId: 'season-1',
			seriesId: 'series-1',
			seriesTitle: '某动画',
			seriesPath: 'E:////库////某动画',
			seriesMainSeasonId: '',
			path: '第2季',
			title: '第二季',
			episodes: [
				{ id: 'e1', fileName: '01.mp4', sort: 1, episodeNumber: 1 },
				{ id: 'e2', fileName: 'EXTRA.mp4', sort: 2, episodeNumber: 1.5 },
				{ id: 'e3', fileName: '02.mp4', sort: 3, episodeNumber: 2 },
			],
		};
		const preview = buildSeasonPreview(input, official);
		expect(preview.episodes.map((item) => [item.fileName, item.kind, item.position])).toEqual([
			['01.mp4', 'main', 1],
			['02.mp4', 'main', 2],
			['EXTRA.mp4', 'unmatched', 3],
		]);
	});

	it('未匹配的文件排在末尾并保留文件名标题', () => {
		// 官方正片是 0..2、SP 序号是 3；09 既不在正片里也不对应任何 SP
		const preview = buildSeasonPreview(localSeason(['01.mp4', '02.mp4', '09.mp4']), official);
		expect(preview.alignment).toBe('partial');
		expect(preview.episodes.at(-1)).toMatchObject({ kind: 'unmatched', title: '09', position: 3 });
	});

	it('规则失败且有 AI 结果时采用 AI 映射，顺序仍取自文件名', () => {
		// EXTRA 没有编号也没有特别篇标记，规则无法归属，此时才轮到 AI
		const input = localSeason(['01.mp4', '02.mp4', 'EXTRA.mp4']);
		const aiMap = new Map([
			['01.mp4', official[1]!],
			['02.mp4', official[2]!],
			['EXTRA.mp4', official[3]!],
		]);
		const preview = buildSeasonPreview(input, official, aiMap);
		expect(preview.alignment).toBe('ai');
		expect(preview.episodes.map((item) => [item.position, item.title])).toEqual([
			[1, '第1话'],
			[2, '第2话'],
			[3, 'SP'],
		]);
	});

	it('官方 sort 为 18.5 时预览插在旧排序 18 与 19 之间', () => {
		const input = localSeason(['18.mp4', '19.mp4', 'EXTRA.mp4']);
		const decimalOfficial = collectOfficialEpisodes([
			{
				subjectId: 222,
				partIndex: 0,
				episodes: [
					episode({ id: 18, sort: 18, name_cn: '第18话' }),
					episode({ id: 19, sort: 19, name_cn: '第19话' }),
					episode({ id: 20, sort: 18.5, name_cn: '第18.5话' }),
				],
			},
		]);
		const bySort = new Map(decimalOfficial.map((item) => [item.sort, item]));
		const aiMap = new Map([
			['18.mp4', bySort.get(18)!],
			['19.mp4', bySort.get(19)!],
			['EXTRA.mp4', bySort.get(18.5)!],
		]);
		const preview = buildSeasonPreview(input, decimalOfficial, aiMap);
		expect(preview.episodes.map((item) => [item.fileName, item.officialSort])).toEqual([
			['18.mp4', 18],
			['EXTRA.mp4', 18.5],
			['19.mp4', 19],
		]);
	});

	it('规则失败且没有 AI 结果时标记为待人工确认', () => {
		const preview = buildSeasonPreview(localSeason(['01.mp4', 'EXTRA.mp4']), official);
		expect(preview.alignment).toBe('partial');
		expect(preview.notes.some((note) => note.includes('请手动确认'))).toBe(true);
	});

	it('OVA 独立条目匹配后排在正片之后，不按自己的集号插进正片中间', () => {
		const mixed = collectOfficialEpisodes([
			{
				subjectId: 111,
				partIndex: 0,
				platform: 'TV',
				episodes: [
					episode({ id: 1, sort: 1, name_cn: '第1话' }),
					episode({ id: 2, sort: 2, name_cn: '第2话' }),
				],
			},
			{
				subjectId: 222,
				partIndex: 1,
				platform: 'OVA',
				episodes: [
					episode({ id: 11, subject_id: 222, sort: 1, name_cn: 'OVA 上' }),
					episode({ id: 12, subject_id: 222, sort: 2, name_cn: 'OVA 下' }),
				],
			},
		]);
		const input = localSeason(['01.mp4', '02.mp4', 'OVA1.mp4', 'OVA2.mp4']);
		const aiMap = new Map([
			['01.mp4', mixed[0]!],
			['02.mp4', mixed[1]!],
			['OVA1.mp4', mixed[2]!],
			['OVA2.mp4', mixed[3]!],
		]);
		const preview = buildSeasonPreview(input, mixed, aiMap);
		expect(preview.episodes.map((item) => [item.fileName, item.kind, item.position])).toEqual([
			['01.mp4', 'main', 1],
			['02.mp4', 'main', 2],
			['OVA1.mp4', 'ova', 3],
			['OVA2.mp4', 'ova', 4],
		]);
	});

	it('特别篇不写集号数字，且排在正片之后', () => {
		const special = collectOfficialEpisodes([
			{
				subjectId: 111,
				partIndex: 0,
				platform: 'TV',
				episodes: [
					episode({ id: 1, sort: 1, name_cn: '第1话' }),
					episode({ id: 2, type: 1, sort: 1, name_cn: 'SP 第1话' }),
					episode({ id: 3, sort: 2, name_cn: '第2话' }),
				],
			},
		]);
		const input = localSeason(['01.mp4', '02.mp4', 'SP.mp4']);
		const aiMap = new Map([
			['01.mp4', special[0]!],
			['02.mp4', special[1]!],
			['SP.mp4', special[2]!],
		]);
		const preview = buildSeasonPreview(input, special, aiMap);
		expect(preview.episodes.map((item) => [item.fileName, item.kind, item.officialSort, item.position])).toEqual([
			['01.mp4', 'main', 1, 1],
			['02.mp4', 'main', 2, 2],
			['SP.mp4', 'special', null, 3],
		]);
		expect(preview.episodes.at(-1)!.episodeNumberEnd).toBeNull();
	});

	it('非正片默认不写集号，补充说明经 AI numbers 可显式指定集数（含 0）', () => {
		const prologueOfficial = collectOfficialEpisodes([
			{
				subjectId: 111,
				partIndex: 0,
				platform: 'TV',
				episodes: [
					episode({ id: 1, sort: 1, name_cn: '第1话' }),
					episode({ id: 2, sort: 2, name_cn: '第2话' }),
					episode({ id: 3, type: 1, sort: 0, name_cn: '序章' }),
				],
			},
		]);
		const input = localSeason(['00.mp4', '01.mp4', '02.mp4']);
		const aiMap = new Map([
			['00.mp4', prologueOfficial[2]!],
			['01.mp4', prologueOfficial[0]!],
			['02.mp4', prologueOfficial[1]!],
		]);
		// 不带 numbers：特别篇不写集号
		expect(buildSeasonPreview(input, prologueOfficial, aiMap).episodes.at(-1)!.officialSort).toBeNull();

		const preview = buildSeasonPreview(
			input,
			prologueOfficial,
			aiMap,
			void 0,
			void 0,
			void 0,
			new Map([['00.mp4', 0]]),
		);
		const prologue = preview.episodes.find((item) => item.fileName === '00.mp4')!;
		expect([
			prologue.fileName,
			prologue.kind,
			prologue.officialSort,
			prologue.episodeNumberEnd,
			prologue.position,
		]).toEqual(['00.mp4', 'special', 0, null, 1]);
		expect(preview.episodes.map((item) => item.fileName)).toEqual(['00.mp4', '01.mp4', '02.mp4']);
	});

	it('有集数的排前面并按集数升序，无集数的特别篇 / OVA / 未匹配依次排后', () => {
		const grouped = collectOfficialEpisodes([
			{
				subjectId: 111,
				partIndex: 0,
				platform: 'TV',
				episodes: [
					episode({ id: 1, sort: 1, name_cn: '第1话' }),
					episode({ id: 2, sort: 2, name_cn: '第2话' }),
					episode({ id: 3, type: 1, sort: 0, name_cn: '序章' }),
				],
			},
			{
				subjectId: 222,
				partIndex: 1,
				platform: 'OVA',
				episodes: [episode({ id: 4, subject_id: 222, sort: 1, name_cn: 'OVA 上' })],
			},
		]);
		const input = localSeason(['第2话.mp4', '序章.mp4', 'OVA.mp4', '01.mp4', 'EXTRA.mp4']);
		const aiMap = new Map([
			['第2话.mp4', grouped[1]!],
			['序章.mp4', grouped[2]!],
			['OVA.mp4', grouped[3]!],
			['01.mp4', grouped[0]!],
			['EXTRA.mp4', null],
		]);
		// 序章官方 sort=0 但未指定集数（非正片不写集号）：没有集数，排在正片之后
		const preview = buildSeasonPreview(input, grouped, aiMap);
		expect(preview.episodes.map((item) => [item.fileName, item.kind, item.officialSort])).toEqual([
			['01.mp4', 'main', 1],
			['第2话.mp4', 'main', 2],
			['序章.mp4', 'special', null],
			['OVA.mp4', 'ova', null],
			['EXTRA.mp4', 'unmatched', null],
		]);
		// 指定集数 0 后成为有效集数，排到正片第 1 话之前
		const numbered = buildSeasonPreview(input, grouped, aiMap, void 0, void 0, void 0, new Map([['序章.mp4', 0]]));
		expect(numbered.episodes.map((item) => item.fileName)).toEqual([
			'序章.mp4',
			'01.mp4',
			'第2话.mp4',
			'OVA.mp4',
			'EXTRA.mp4',
		]);
		expect(numbered.episodes.map((item) => item.position)).toEqual([1, 2, 3, 4, 5]);
	});

	it('AI 映射的官方集号覆盖文件名解析结果，不按文件集号自行配对', () => {
		const input = localSeason(['01.mp4', '02.mp4']);
		const aiMap = new Map([
			['01.mp4', official[2]!],
			['02.mp4', official[1]!],
		]);
		const preview = buildSeasonPreview(input, official, aiMap);
		expect(preview.alignment).toBe('ai');
		expect(preview.episodes.map((item) => [item.fileName, item.officialSort, item.title])).toEqual([
			['02.mp4', 1, '第1话'],
			['01.mp4', 2, '第2话'],
		]);
	});

	it('AI 按说明改写集类型后归到非正片区，不取官方集号', () => {
		const input = localSeason(['01.mp4', '02.mp4', 'EXTRA.mp4']);
		const aiMap = new Map([
			['01.mp4', official[0]!],
			['02.mp4', official[1]!],
			['EXTRA.mp4', official[2]!],
		]);
		const aiKinds = new Map<string, string>([['01.mp4', 'ova']]);
		const preview = buildSeasonPreview(input, official, aiMap, void 0, void 0, aiKinds);
		expect(preview.episodes.map((item) => [item.fileName, item.kind, item.officialSort, item.position])).toEqual([
			['02.mp4', 'main', 1, 1],
			['EXTRA.mp4', 'main', 2, 2],
			['01.mp4', 'ova', null, 3],
		]);
	});

	it('规则命中时忽略 AI 集类型（没有应用 AI 映射）', () => {
		const input = localSeason(['01.mp4', '02.mp4']);
		const aiKinds = new Map([['01.mp4', 'ova']]);
		const preview = buildSeasonPreview(input, official, void 0, void 0, void 0, aiKinds);
		expect(preview.alignment).toBe('rule');
		expect(preview.episodes[0]!.kind).toBe('main');
		expect(preview.episodes[0]!.officialSort).toBe(1);
	});
});

describe('季标题规范化', () => {
	it('单条目直接使用条目名', () => {
		expect(normalizeSeasonTitle(['无职转生 第二季'])).toBe('无职转生 第二季');
	});

	it('多条目只保留差异部分', () => {
		expect(
			normalizeSeasonTitle(['无职转生～到了异世界就拿出真本事～', '无职转生～到了异世界就拿出真本事～ 第2部分']),
		).toBe('无职转生～到了异世界就拿出真本事～ / 第2部分');
	});

	it('多条目之间用分隔符，避免被读成一个标题', () => {
		// 「某动画 OVA」会被理解成这一季就是 OVA；分隔符表明是并列的几个来源
		expect(normalizeSeasonTitle(['某动画', '某动画 OVA'])).toBe('某动画 / OVA');
		expect(normalizeSeasonTitle(['某动画', '某动画 OVA', '某动画 特别篇'])).toBe('某动画 / OVA / 特别篇');
	});

	it('名称完全相同时不重复追加', () => {
		expect(normalizeSeasonTitle(['同名', '同名'])).toBe('同名');
	});

	it('空数组返回空串', () => {
		expect(normalizeSeasonTitle([])).toBe('');
	});
});

describe('候选与条目排序', () => {
	it('候选去重并按首播日期排序', () => {
		const candidates = normalizeCandidates([
			{ id: 2, name: 'B', name_cn: '乙', date: '2024-01-01', platform: 'OVA' },
			{ id: 1, name: 'A', name_cn: '甲', date: '2021-01-01' },
			{ id: 2, name: 'B', name_cn: '乙', date: '2024-01-01' },
		]);
		expect(candidates.map((item) => item.id)).toEqual([1, 2]);
		// 平台随候选一起带回：请求数据面板据此区分正片与 OVA/剧场版
		expect(candidates[1]!.platform).toBe('OVA');
	});

	it('buildOfficial 把条目平台带到官方条目上', () => {
		const parts = buildOfficial(
			[1, 2],
			new Map([
				[1, []],
				[2, []],
			]),
			new Map([
				[1, { id: 1, name: 'A', name_cn: '', platform: 'TV' }],
				[2, { id: 2, name: 'B', name_cn: '', platform: 'OVA' }],
			]),
		);
		expect(parts.map((part) => [part.subjectId, part.platform])).toEqual([
			[1, 'TV'],
			[2, 'OVA'],
		]);
	});

	it('条目按首播日期决定 partIndex', () => {
		const details = new Map([
			[10, { id: 10, name: '', name_cn: '', date: '2021-10-01' }],
			[20, { id: 20, name: '', name_cn: '', date: '2021-01-01' }],
		]);
		expect(orderSubjects([10, 20], details)).toEqual([20, 10]);
	});
});

describe('排序数组校验', () => {
	const allowed = ['a', 'b', 'c'];

	it('完整排列通过', () => {
		expect(validateOrder(['c', 'a', 'b'], allowed)).toEqual({ ok: true });
	});

	it('长度不符', () => {
		expect(validateOrder(['a', 'b'], allowed)).toMatchObject({ ok: false });
	});

	it('存在重复', () => {
		expect(validateOrder(['a', 'a', 'b'], allowed)).toMatchObject({
			ok: false,
			message: expect.stringContaining('重复'),
		});
	});

	it('存在不属于该季的 id', () => {
		expect(validateOrder(['a', 'b', 'x'], allowed)).toMatchObject({
			ok: false,
			message: expect.stringContaining('不属于'),
		});
	});
});

describe('buildKeywords', () => {
	it('默认只有主系列标题，目录名不参与', () => {
		expect(buildKeywords('碧蓝航线', [])).toEqual(['碧蓝航线']);
	});

	it('带上被显式加入的标题：父系列搜不到成员条目', () => {
		expect(buildKeywords('微速前进', ['微速前行！'])).toEqual(['微速前进', '微速前行！']);
	});

	it('空值与重复项不会产生多余关键词', () => {
		expect(buildKeywords('  ', ['', '标题', '标题'])).toEqual(['标题']);
	});
});

describe('normalizeHint', () => {
	it('trim 后为空视为没填', () => {
		// 前端清空输入框后提交的是空串：它与「没填」必须同义，否则预览会白白为每季调一次模型
		expect(normalizeHint('  ')).toBeUndefined();
		expect(normalizeHint('')).toBeUndefined();
		expect(normalizeHint(null)).toBeUndefined();
		expect(normalizeHint(void 0)).toBeUndefined();
	});

	it('保留说明正文并去掉首尾空白', () => {
		expect(normalizeHint('  第二季对应第 2 部分 ')).toBe('第二季对应第 2 部分');
	});
});
