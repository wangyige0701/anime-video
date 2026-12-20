import { describe, expect, it } from 'vitest';
import type { BangumiMatchSeason, BangumiPreviewResult, BangumiPreviewSeason } from '../../web/src/@types/bangumi-sync';
import type { BangumiCurrentSnapshot } from '../../web/src/utils/bangumiSync';
import {
	buildApplyInput,
	buildCurrentSnapshot,
	buildSeasonMapping,
	createSelection,
	describeAlignment,
	describeSearchProgress,
	describeSelectionSummary,
	describeSyncFooter,
	diffPreview,
	episodeChangeFields,
	orderSeasonsBySuggestion,
	previewSeasonHeading,
	selectedMainSeasonId,
	summarizeSelection,
} from '../../web/src/utils/bangumiSync';

describe('previewSeasonHeading', () => {
	it('确认页用当前季标题辨认本地季，不用目录名或待写入标题', () => {
		expect(previewSeasonHeading({ fromTitle: '平凡职业造就世界最强', path: '第1季' }, 0)).toBe(
			'平凡职业造就世界最强',
		);
	});

	it('当前季标题为空时回退目录名，两者都为空时回退序号', () => {
		expect(previewSeasonHeading({ fromTitle: ' ', path: '第1季' }, 0)).toBe('第1季');
		expect(previewSeasonHeading({ fromTitle: '', path: '' }, 1)).toBe('第 2 季');
	});
});

describe('selectedMainSeasonId', () => {
	it('未操作时保留候选中的第二季，不静默切到第一季', () => {
		expect(selectedMainSeasonId(['s1', 's2'], '', 's2')).toBe('s2');
	});

	it('显式改选优先于当前主季', () => {
		expect(selectedMainSeasonId(['s1', 's2'], 's1', 's2')).toBe('s1');
	});

	it('当前主季不在本次候选里仍保持原值', () => {
		expect(selectedMainSeasonId(['s1'], '', 'historical')).toBe('historical');
	});

	it('从未设置主季时取第一季，空候选则保持空值', () => {
		expect(selectedMainSeasonId(['s1', 's2'], '', '')).toBe('s1');
		expect(selectedMainSeasonId([], '', '')).toBe('');
	});
});

function season(seasonId: string, order?: number, subjectIds: number[] = []): BangumiMatchSeason {
	return {
		seasonId,
		title: '',
		path: `无职转生/${seasonId}`,
		fileCount: 12,
		specialCount: 0,
		sampleFiles: ['01.mp4'],
		order,
		subjectIds,
	};
}

function previewSeason(
	seasonId: string,
	episodes: Array<[string, string] | [string, string, 'main' | 'special' | 'unmatched']>,
	extra?: Partial<BangumiPreviewSeason>,
): BangumiPreviewSeason {
	return {
		seasonId,
		seriesId: 'series-1',
		seriesTitle: '某动画',
		seriesPath: 'E:////库////某动画',
		seriesMainSeasonId: '',
		subjectIds: [],
		path: `无职转生/${seasonId}`,
		fromTitle: '旧标题',
		title: '新标题',
		alignment: 'rule' as const,
		episodes: episodes.map(([episodeId, title, kind], index) => ({
			episodeId,
			fileName: `${index + 1}.mp4`,
			position: index + 1,
			officialSort: kind === 'unmatched' ? null : index + 1,
			kind: kind ?? ('main' as const),
			title,
			officialTitle: title,
			coveredCount: 0,
			coveredTitles: [],
			episodeNumberEnd: null,
		})),
		missing: [],
		notes: [],
		warnings: [],
		// 季资料默认与本地一致（空值）：资料字段单独有用例覆盖，不让每个用例都被它们干扰
		profile: {
			title: '新标题',
			description: '',
			date: null,
			status: 0,
			types: [],
			typesMatched: [],
			typesUnmatched: [],
		},
		...extra,
	};
}

function preview(seasons: BangumiPreviewSeason[]): BangumiPreviewResult {
	return {
		seriesId: 'series-1',
		seasons,
		subjects: [],
		subjectRequests: [],
		warnings: [],
	};
}

/**
 * 对比用的本地季快照：默认「已独立、资料为空」。
 *
 * 资料字段默认空值，让各用例只关心自己那一条；`asEntry: true` 表示已独立，
 * 避免每个 buildApplyInput 用例都被默认的归属变更干扰。
 */
function snapshotSeason(
	overrides?: Partial<BangumiCurrentSnapshot['seasons'][number]>,
): BangumiCurrentSnapshot['seasons'][number] {
	return {
		seasonId: 'a',
		title: '新标题',
		description: '',
		date: null,
		status: 0,
		types: [],
		asEntry: true,
		subjectIds: [123],
		episodeIds: ['e1', 'e2'],
		episodeTitles: { e1: '第一话', e2: '第二话' },
		episodeKinds: { e1: 'main' as const, e2: 'main' as const },
		episodeNumbers: { e1: 1, e2: 2 },
		images: [],
		...overrides,
	};
}

function snapshot(overrides?: Partial<BangumiCurrentSnapshot>): BangumiCurrentSnapshot {
	return {
		// 系列主节点只剩图集：展示字段是主季投影，不参与同步对比
		series: { images: [] },
		seasons: [snapshotSeason()],
		...overrides,
	};
}

describe('orderSeasonsBySuggestion', () => {
	it('按 AI 建议的季顺序排列', () => {
		const result = orderSeasonsBySuggestion([season('a', 3), season('b', 1), season('c', 2)]);
		expect(result.map((item) => item.seasonId)).toEqual(['b', 'c', 'a']);
	});

	it('缺少建议顺序时保留本地顺序，并与已给出的顺序混合排序', () => {
		const result = orderSeasonsBySuggestion([season('a'), season('b', 1), season('c')]);
		// a 没有顺序时按原下标 1 参与比较，b 的 order 也是 1，稳定排序让 a 在前
		expect(result.map((item) => item.seasonId)).toEqual(['a', 'b', 'c']);
	});

	it('全部缺少顺序时完全保持本地顺序', () => {
		const result = orderSeasonsBySuggestion([season('c'), season('a'), season('b')]);
		expect(result.map((item) => item.seasonId)).toEqual(['c', 'a', 'b']);
	});
});

describe('buildSeasonMapping', () => {
	it('去重条目 id 并保留季的排列顺序', () => {
		const mapping = buildSeasonMapping([season('a', 2, [100, 100]), season('b', 1, [200])]);
		expect(mapping).toEqual([
			{ seasonId: 'b', subjectIds: [200] },
			{ seasonId: 'a', subjectIds: [100] },
		]);
	});

	it('没有条目的季传空数组，交由服务端排除', () => {
		expect(buildSeasonMapping([season('a')])).toEqual([{ seasonId: 'a', subjectIds: [] }]);
	});
});

describe('createSelection', () => {
	it('空标题的集默认不勾选，多集的季默认勾选重排', () => {
		const selection = createSelection(
			preview([
				previewSeason('a', [
					['e1', '第一话'],
					['e2', '  '],
				]),
				previewSeason('b', [['e3', '剧场版']]),
			]),
		);
		expect(selection.seasons[0]!.title).toBe(true);
		expect(selection.seasons[0]!.episodes).toEqual({ e1: true, e2: false });
		expect(selection.seasons[0]!.order).toBe(true);
		expect(selection.seasons[1]!.order).toBe(false);
		// 预览里只有绑定条目的季，默认把它们设为独立条目
		expect(selection.seasons[0]!.entry).toBe(true);
		// 资料缺失（空简介、无日期、状态 0、无类型）默认不勾选，不能当成「清空本地值」
		expect(selection.seasons[0]!.profile).toEqual({
			description: false,
			date: false,
			status: false,
			types: false,
		});
	});

	it('季资料有值时默认勾选；已独立的季不再重复提交归属', () => {
		const data = preview([
			previewSeason('a', [['e1', '第一话']], {
				profile: {
					title: '新标题',
					description: '季简介',
					date: [2024, 4],
					status: 3,
					types: [1],
					typesMatched: ['TV'],
					typesUnmatched: [],
				},
			}),
		]);
		const diff = diffPreview(data, snapshot({ seasons: [snapshotSeason({ asEntry: true })] }));
		const selection = createSelection(data, diff);
		expect(selection.seasons[0]!.profile).toEqual({
			description: true,
			date: true,
			status: true,
			types: true,
		});
		expect(selection.seasons[0]!.entry).toBe(false);
	});
});

describe('buildApplyInput', () => {
	it('排序始终是该季全部集的排列，不受逐集勾选影响', () => {
		const data = preview([
			previewSeason('a', [
				['e1', '第一话'],
				['e2', '第二话'],
				['e3', '第三话'],
			]),
		]);
		const selection = createSelection(data);
		selection.seasons[0]!.episodes = { e1: false, e2: true, e3: false };
		const input = buildApplyInput(data, selection);
		expect(input.seasons).toEqual([
			{
				seasonId: 'a',
				title: '新标题',
				// 预览里的季默认独立：没有 diff 说明它尚未独立
				asEntry: true,
				order: ['e1', 'e2', 'e3'],
				episodes: [{ episodeId: 'e2', title: '第二话', kind: 'main', episodeNumber: 2 }],
			},
		]);
	});

	it('特别篇集提交时带上 kind，未匹配的集只写标题', () => {
		const data = preview([
			previewSeason('a', [
				['e1', '第0话'],
				['e2', '拾遗'],
			]),
		]);
		data.seasons[0]!.episodes[0]!.kind = 'special';
		data.seasons[0]!.episodes[1]!.kind = 'unmatched';
		data.seasons[0]!.episodes[1]!.officialSort = null;
		const selection = createSelection(data);
		selection.seasons[0]!.episodes = { e1: true, e2: true };
		const input = buildApplyInput(data, selection);
		expect(input.seasons?.[0]?.episodes).toEqual([
			{ episodeId: 'e1', title: '第0话', kind: 'special', episodeNumber: 1 },
			// 对不上的集显式下发 null：清掉以前同步固化的假集号
			{ episodeId: 'e2', title: '拾遗', episodeNumber: null },
		]);
	});

	it('OVA 与自定义集类型原样提交，预设大小写归一', () => {
		const data = preview([
			previewSeason('a', [
				['e1', 'OVA 上'],
				['e2', '番外篇'],
			]),
		]);
		data.seasons[0]!.episodes[0]!.kind = 'OVA';
		data.seasons[0]!.episodes[1]!.kind = ' 番外  篇 ';
		const selection = createSelection(data);
		selection.seasons[0]!.episodes = { e1: true, e2: true };
		expect(buildApplyInput(data, selection).seasons?.[0]?.episodes).toEqual([
			{ episodeId: 'e1', title: 'OVA 上', kind: 'ova', episodeNumber: 1 },
			{ episodeId: 'e2', title: '番外篇', kind: '番外 篇', episodeNumber: 2 },
		]);
	});

	it('合并集提交时带结束集号，单集不带', () => {
		const data = preview([
			previewSeason('a', [
				['e1', '第一话／第二话／第三话'],
				['e2', '第四话'],
			]),
		]);
		data.seasons[0]!.episodes[0]!.episodeNumberEnd = 3;
		const selection = createSelection(data);
		selection.seasons[0]!.episodes = { e1: true, e2: true };
		expect(buildApplyInput(data, selection).seasons?.[0]?.episodes).toEqual([
			{ episodeId: 'e1', title: '第一话／第二话／第三话', kind: 'main', episodeNumber: 1, episodeNumberEnd: 3 },
			// 结束集号缺省即「单集」：服务端据此清掉该集可能残留的旧区间
			{ episodeId: 'e2', title: '第四话', kind: 'main', episodeNumber: 2 },
		]);
	});

	it('区间变化也算集数有变化', () => {
		const data = preview([previewSeason('a', [['e1', '第一话']])]);
		data.seasons[0]!.episodes[0]!.episodeNumberEnd = 3;
		const single = snapshot({ seasons: [snapshotSeason({ episodeIds: ['e1'], episodeNumbers: { e1: 1 } })] });
		expect(diffPreview(data, single).seasons[0]!.episodes.e1).toBe(false);
		const ranged = snapshot({
			seasons: [snapshotSeason({ episodeIds: ['e1'], episodeNumbers: { e1: 1 }, episodeNumberEnds: { e1: 3 } })],
		});
		expect(diffPreview(data, ranged).seasons[0]!.episodes.e1).toBe(true);
	});

	it('显式指定的第 0 集按有效集号提交，并作为变化显示', () => {
		const data = preview([previewSeason('a', [['e1', '序章', 'special']])]);
		data.seasons[0]!.episodes[0]!.officialSort = 0;
		const selection = createSelection(data);
		selection.seasons[0]!.episodes = { e1: true };
		expect(buildApplyInput(data, selection).seasons?.[0]?.episodes).toEqual([
			{ episodeId: 'e1', title: '序章', kind: 'special', episodeNumber: 0 },
		]);

		const local = snapshot({
			seasons: [
				snapshotSeason({
					episodeIds: ['e1'],
					episodeTitles: { e1: '序章' },
					episodeKinds: { e1: 'special' },
					episodeNumbers: {},
				}),
			],
		});
		expect(diffPreview(data, local).seasons[0]!.episodes.e1).toBe(false);
		const synced = snapshot({
			seasons: [
				snapshotSeason({
					episodeIds: ['e1'],
					episodeTitles: { e1: '序章' },
					episodeKinds: { e1: 'special' },
					episodeNumbers: { e1: 0 },
				}),
			],
		});
		expect(diffPreview(data, synced).seasons[0]!.episodes.e1).toBe(true);
	});

	it('取消重排后不下发 order', () => {
		const data = preview([
			previewSeason('a', [
				['e1', '第一话'],
				['e2', '第二话'],
			]),
		]);
		const selection = createSelection(data);
		selection.seasons[0]!.order = false;
		expect(buildApplyInput(data, selection).seasons?.[0]?.order).toBeUndefined();
	});

	it('整季都不勾选时该季不出现在提交内容里', () => {
		const data = preview([
			previewSeason('a', [
				['e1', '第一话'],
				['e2', '第二话'],
			]),
		]);
		const selection = createSelection(data);
		selection.seasons[0] = {
			seasonId: 'a',
			title: false,
			profile: { description: false, date: false, status: false, types: false },
			entry: false,
			order: false,
			episodes: { e1: false, e2: false },
		};
		expect(buildApplyInput(data, selection)).toEqual({});
	});
});

describe('summarizeSelection', () => {
	it('按季标题、重排与集标题分别统计', () => {
		const data = preview([
			previewSeason('a', [
				['e1', '第一话'],
				['e2', '第二话'],
			]),
			previewSeason('b', [['e3', '第三话']]),
		]);
		const summary = summarizeSelection(buildApplyInput(data, createSelection(data)));
		expect(summary).toEqual({
			seasons: 2,
			// 系列标题与主季不在这里产生：`buildApplyInput()` 只拼季，两项都由对话框单独传
			seriesTitle: 0,
			mainSeason: 0,
			// 两季各一个季标题
			titles: 2,
			// 预览里没有季资料，profiles 为 0；两个季默认独立，各算一项
			profiles: 0,
			entries: 2,
			orders: 1,
			episodes: 3,
			images: 0,
			total: 8,
		});
	});

	it('系列标题单独计一项：与季标题分开，页脚文案也说得出是哪一个', () => {
		const summary = summarizeSelection({ series: { title: '葬送的芙莉莲' } });
		expect(summary).toMatchObject({ seriesTitle: 1, titles: 0, total: 1 });
		expect(describeSelectionSummary(summary)).toBe('将写入 1 项：系列标题');
	});

	it('切换主季也计一项：只改主季时不会被当成空提交拦掉', () => {
		const summary = summarizeSelection({ series: { mainSeasonId: 's1' } });
		expect(summary).toMatchObject({ mainSeason: 1, total: 1 });
		expect(describeSelectionSummary(summary)).toBe('将写入 1 项：主季');
	});

	it('成员系列各自的主季按系列计数：两个成员就是两项', () => {
		const summary = summarizeSelection({
			series: { mainSeasonId: 's1' },
			memberSeries: [
				{ seriesId: 'a', mainSeasonId: 'a1' },
				{ seriesId: 'b', mainSeasonId: 'b1' },
			],
		});
		expect(summary).toMatchObject({ mainSeason: 3, total: 3 });
		// 页脚只说「主季」，不按系列拆：用户在确认页已经逐个看过 tab
		expect(describeSelectionSummary(summary)).toBe('将写入 3 项：主季');
	});

	it('成员系列自己的标题与封面也各计一项：只在成员 tab 改过时不会被当成空提交', () => {
		const summary = summarizeSelection({
			memberSeries: [{ seriesId: 'a', title: '成员名', images: ['.img/x.jpg', '.img/y.jpg'] }],
		});
		expect(summary).toMatchObject({ seriesTitle: 1, images: 2, total: 3 });
		expect(describeSelectionSummary(summary)).toBe('将写入 3 项：系列标题 · 图片 2 张');
	});

	it('空提交的 total 为 0', () => {
		expect(summarizeSelection({})).toEqual({
			seasons: 0,
			seriesTitle: 0,
			mainSeason: 0,
			titles: 0,
			orders: 0,
			episodes: 0,
			profiles: 0,
			entries: 0,
			images: 0,
			total: 0,
		});
	});
});

describe('describeAlignment', () => {
	it('三种对齐方式都有明确文案', () => {
		expect(describeAlignment('rule')).toBe('按集号自动对齐');
		expect(describeAlignment('ai')).toBe('由模型对齐');
		expect(describeAlignment('partial')).toBe('部分对齐');
	});
});

describe('diffPreview', () => {
	it('标题相同但旧集缺数字时仅提示补写集数，不误称要替换标题', () => {
		expect(
			episodeChangeFields({ title: '第一话', kind: 'main', officialSort: 1 }, { title: '第一话', kind: 'main' }),
		).toEqual({ title: false, kind: false, number: true });
	});
	it('逐项一致时全部标记为相同', () => {
		const data = preview([
			previewSeason(
				'a',
				[
					['e1', '第一话'],
					['e2', '第二话'],
				],
				{
					fromTitle: '新标题',
					profile: {
						title: '新标题',
						description: '季简介',
						date: [2024, 4],
						status: 3,
						types: [1],
						typesMatched: ['TV'],
						typesUnmatched: [],
					},
				},
			),
		]);
		const diff = diffPreview(data, {
			...snapshot(),
			seasons: [snapshotSeason({ description: '季简介', date: [2024, 4], status: 3, types: [1] })],
		});
		expect(diff.seasons[0]).toEqual({
			title: true,
			description: true,
			date: true,
			status: true,
			types: true,
			entry: true,
			order: true,
			episodes: { e1: true, e2: true },
		});
	});

	it('季标题只差首尾空白算没有变化', () => {
		const data = preview([previewSeason('a', [['e1', '第一话']], { fromTitle: '新标题' })]);
		const diff = diffPreview(data, snapshot({ seasons: [snapshotSeason({ title: ' 新标题 ' })] }));
		expect(diff.seasons[0]!.title).toBe(true);
	});

	it('标题一致但集类型不同也算有变化，否则改不回特别篇', () => {
		const data = preview([
			previewSeason('a', [
				['e1', '第一话'],
				['e2', '第二话', 'special'],
			]),
		]);
		const diff = diffPreview(data, snapshot());
		expect(diff.seasons[0]!.episodes).toEqual({ e1: true, e2: false });
	});

	it('标题一致但旧数据没有集数数字时仍同步，已有 18.5 时判为一致', () => {
		const data = preview([
			previewSeason('a', [
				['e1', '第一话'],
				['e2', '第二话'],
			]),
		]);
		data.seasons[0]!.episodes[1]!.officialSort = 18.5;
		const old = snapshot({ seasons: [snapshotSeason({ episodeNumbers: {} })] });
		expect(diffPreview(data, old).seasons[0]!.episodes).toEqual({ e1: false, e2: false });
		const synced = snapshot({ seasons: [snapshotSeason({ episodeNumbers: { e1: 1, e2: 18.5 } })] });
		expect(diffPreview(data, synced).seasons[0]!.episodes).toEqual({ e1: true, e2: true });
	});

	it('对不上的集本地还留着旧集号时判为要清空', () => {
		const data = preview([
			previewSeason('a', [
				['e1', '第一话'],
				['e2', '拾遗', 'unmatched'],
			]),
		]);
		data.seasons[0]!.episodes[1]!.officialSort = null;
		const stale = snapshot({
			seasons: [
				snapshotSeason({
					episodeIds: ['e1', 'e2'],
					episodeTitles: { e1: '第一话', e2: '拾遗' },
					episodeNumbers: { e1: 1, e2: 6 },
				}),
			],
		});
		expect(diffPreview(data, stale).seasons[0]!.episodes.e2).toBe(false);
		const clean = snapshot({
			seasons: [
				snapshotSeason({
					episodeIds: ['e1', 'e2'],
					episodeTitles: { e1: '第一话', e2: '拾遗' },
					episodeNumbers: { e1: 1 },
				}),
			],
		});
		expect(diffPreview(data, clean).seasons[0]!.episodes.e2).toBe(true);
	});

	it('未匹配的集不写类型，没有旧集号时本地原值不变所以视为一致', () => {
		const data = preview([
			previewSeason('a', [
				['e1', '第一话'],
				['e2', '第二话', 'unmatched'],
			]),
		]);
		// e2 本地没有集号：同步只会清空（无变化），不写 kind，整行算一致
		const diff = diffPreview(
			data,
			snapshot({
				seasons: [
					snapshotSeason({
						episodeIds: ['e1', 'e2'],
						episodeTitles: { e1: '第一话', e2: '第二话' },
						episodeNumbers: { e1: 1 },
					}),
				],
			}),
		);
		expect(diff.seasons[0]!.episodes.e2).toBe(true);
	});

	it('顺序不同或集数不同都判为重排有意义', () => {
		const data = preview([
			previewSeason('a', [
				['e2', '第二话'],
				['e1', '第一话'],
			]),
		]);
		expect(diffPreview(data, snapshot()).seasons[0]!.order).toBe(false);
		const extra = preview([
			previewSeason('a', [
				['e1', '第一话'],
				['e2', '第二话'],
				['e3', '第三话'],
			]),
		]);
		expect(diffPreview(extra, snapshot()).seasons[0]!.order).toBe(false);
	});

	it('只有一集的季按「顺序不变」处理，不产生假差异', () => {
		const data = preview([previewSeason('a', [['e1', '第一话']])]);
		const single = snapshot({
			seasons: [
				snapshotSeason({
					episodeIds: ['e1'],
					episodeTitles: { e1: '第一话' },
					episodeKinds: { e1: 'main' },
				}),
			],
		});
		// 单集没有重排的意义。判成「有变化」会让预览显示红字「顺序将调整」，
		// 但复选框同时是禁用的，汇总的更新数还会与实际下发对不上
		expect(diffPreview(data, single).seasons[0]!.order).toBe(true);
		expect(createSelection(data, diffPreview(data, single)).seasons[0]!.order).toBe(false);
	});

	it('季资料缺失的字段不算相同，避免被当作「已一致」提交空值', () => {
		const data = preview([previewSeason('a', [['e1', '第一话']])]);
		const diff = diffPreview(
			data,
			snapshot({ seasons: [snapshotSeason({ description: '', date: null, status: 0, types: [] })] }),
		);
		expect(diff.seasons[0]!.description).toBe(false);
		expect(diff.seasons[0]!.date).toBe(false);
		// status 0 表示没解析出来，同样不算「相同」
		expect(diff.seasons[0]!.status).toBe(false);
	});

	it('一致的项不会被默认勾选，应用数量随之减少', () => {
		const data = preview([
			previewSeason(
				'a',
				[
					['e1', '第一话'],
					['e2', '第二话'],
				],
				{ fromTitle: '新标题' },
			),
		]);
		const diff = diffPreview(data, snapshot());
		const summary = summarizeSelection(buildApplyInput(data, createSelection(data, diff)));
		expect(summary.total).toBe(0);
	});
});

describe('buildCurrentSnapshot', () => {
	it('只取会被同步覆盖的字段，并按当前展示顺序记录季内集', () => {
		const result = buildCurrentSnapshot({
			seasons: [
				{
					id: 's1',
					episodes: [
						{ id: 'e2', title: '第二话', kind: 'main' },
						{ id: 'e1', title: '第一话', kind: 'special' },
					],
				},
			],
		});

		expect(result).toEqual({
			series: { images: [] },
			seasons: [
				{
					seasonId: 's1',
					// 源对象没给季资料时补空值，资料字段才能参与 diff
					title: '',
					description: '',
					date: null,
					status: 0,
					types: [],
					asEntry: false,
					subjectIds: [],
					episodeIds: ['e2', 'e1'],
					episodeTitles: { e2: '第二话', e1: '第一话' },
					images: [],
					episodeKinds: { e2: 'main', e1: 'special' },
					episodeNumbers: {},
					// 合并区间同样要进快照：只看起始集号会把「1-3 变成 1」判成没变化
					episodeNumberEnds: {},
				},
			],
		});
	});

	it('季资料与归属一并进快照，否则「资料是否变化」永远判成有变化', () => {
		const result = buildCurrentSnapshot({
			seasons: [
				{
					id: 's1',
					title: '第一季',
					description: '季简介',
					date: [2024, 4],
					status: 3,
					types: [1],
					asEntry: true,
					subjectIds: [100],
					episodes: [],
				},
			],
		});
		expect(result.seasons[0]).toMatchObject({
			title: '第一季',
			description: '季简介',
			date: [2024, 4],
			status: 3,
			types: [1],
			asEntry: true,
			subjectIds: [100],
		});
	});

	it('类型数组是拷贝：之后改领域对象不会污染已打开的快照', () => {
		const types = [100];
		const result = buildCurrentSnapshot({ seasons: [{ id: 's1', types, episodes: [] }] });
		types.push(1);
		expect(result.seasons[0]!.types).toEqual([100]);
	});

	it('被合并系列的季接在主系列之后，否则成员的季永远判为有变化', () => {
		const result = buildCurrentSnapshot(
			{
				seasons: [{ id: 'main-1', episodes: [{ id: 'm1', title: '第一话', kind: 'main' }] }],
			},
			[{ id: 'member-1', episodes: [{ id: 'x1', title: '第一话', kind: 'special' }] }],
		);

		expect(result.seasons.map((season) => season.seasonId)).toEqual(['main-1', 'member-1']);
		expect(result.seasons[1]!.episodeTitles).toEqual({ x1: '第一话' });
		expect(result.seasons[1]!.episodeKinds).toEqual({ x1: 'special' });
	});

	it('成员系列自己的标题与图集进快照，确认页各 tab 才有对比基准', () => {
		const images = ['.img/m.jpg'];
		const result = buildCurrentSnapshot({ seasons: [] }, [], [{ id: 'series-2', title: '成员系列', images }]);
		expect(result.members).toEqual([{ seriesId: 'series-2', title: '成员系列', images }]);
		// 拷贝：之后改领域对象不会污染已打开的快照
		images.push('.img/n.jpg');
		expect(result.members?.[0]?.images).toEqual(['.img/m.jpg']);
		// 没有成员时字段缺省，快照形状与从前一致（老断言按 toEqual 全量比较）
		expect(buildCurrentSnapshot({ seasons: [] }).members).toBeUndefined();
	});

	it('没有任何季时给出空数组，不报错', () => {
		const result = buildCurrentSnapshot({ seasons: [] });
		expect(result.seasons).toEqual([]);
		expect(result.series.images).toEqual([]);
	});
});

describe('describeSelectionSummary', () => {
	const empty = {
		seasons: 0,
		seriesTitle: 0,
		mainSeason: 0,
		titles: 0,
		orders: 0,
		episodes: 0,
		profiles: 0,
		entries: 0,
		images: 0,
		total: 0,
	};

	it('没有勾选时明确说明，而不是显示 0 项', () => {
		expect(describeSelectionSummary(empty)).toBe('未勾选任何变更');
	});

	it('按季标题、集标题、重排三类拆开计数', () => {
		expect(describeSelectionSummary({ ...empty, seasons: 3, titles: 3, orders: 1, episodes: 5, total: 9 })).toBe(
			'将写入 9 项：季标题 3 · 集资料 5 · 重排 1 季',
		);
	});

	it('只有集标题时不出现空类别', () => {
		expect(describeSelectionSummary({ ...empty, seasons: 1, episodes: 3, total: 3 })).toBe('将写入 3 项：集资料 3');
	});

	it('只勾重排时也能看出重排了几季', () => {
		expect(describeSelectionSummary({ ...empty, seasons: 2, orders: 2, total: 2 })).toBe('将写入 2 项：重排 2 季');
	});
});

describe('describeSyncFooter', () => {
	const base = {
		started: true,
		step: 0,
		matching: false,
		previewing: false,
		applying: false,
		mappedCount: 1,
		total: 8,
	};

	it('未开始时只给取消与开始同步，不会自动检索', () => {
		const buttons = describeSyncFooter({ ...base, started: false });
		expect(buttons.map((button) => button.key)).toEqual(['cancel', 'start']);
		expect(buttons[1]!.content).toBe('开始同步');
		expect(buttons[1]!.type).toBe('primary');
		// 还没开始就谈不上「忙碌」，取消必须可用
		expect(buttons[0]!.disabled).toBe(false);
	});

	it('开始检索后按钮换成匹配步骤的那组', () => {
		expect(describeSyncFooter({ ...base, started: false, matching: true })[1]!.loading).toBe(true);
		expect(describeSyncFooter(base).map((button) => button.key)).toEqual(['cancel', 'rematch', 'preview']);
	});

	it('第一步给出取消、重新匹配、生成预览', () => {
		const buttons = describeSyncFooter(base);
		expect(buttons.map((button) => button.key)).toEqual(['cancel', 'rematch', 'preview']);
		expect(buttons[2]!.content).toBe('生成预览');
		expect(buttons[2]!.type).toBe('primary');
	});

	it('没有选中任何条目时不能生成预览', () => {
		const buttons = describeSyncFooter({ ...base, mappedCount: 0 });
		expect(buttons.find((button) => button.key === 'preview')!.disabled).toBe(true);
	});

	it('匹配进行中禁用取消并给重新匹配加 loading', () => {
		const buttons = describeSyncFooter({ ...base, matching: true });
		expect(buttons[0]!.disabled).toBe(true);
		expect(buttons[1]!.loading).toBe(true);
		// 映射还是上一轮的旧值，此时生成预览会在旧映射上并发跑一次模型对齐
		expect(buttons.find((button) => button.key === 'preview')!.disabled).toBe(true);
	});

	it('资料步骤给出取消、上一步、下一步，不会越过资料直接应用', () => {
		const buttons = describeSyncFooter({ ...base, step: 1 });
		expect(buttons.map((button) => button.key)).toEqual(['cancel', 'back', 'next']);
		expect(buttons[2]!.content).toBe('下一步：剧集');
		expect(buttons[2]!.type).toBe('primary');
		// 资料步骤还没有「应用」：用户要先看完剧集再提交
		expect(buttons.some((button) => button.key === 'apply')).toBe(false);
	});

	it('剧集步骤给出取消、上一步、重新对齐、应用，且按钮文案带数量', () => {
		const buttons = describeSyncFooter({ ...base, step: 2 });
		expect(buttons.map((button) => button.key)).toEqual(['cancel', 'back', 'realign', 'apply']);
		expect(buttons[2]!.content).toBe('重新对齐');
		expect(buttons[3]!.content).toBe('应用 8 项');
		expect(buttons[3]!.disabled).toBe(false);
	});

	it('重新对齐时只有它自己转圈，重新生成预览期间不能回上一步', () => {
		const buttons = describeSyncFooter({ ...base, step: 2, previewing: true });
		expect(buttons.find((button) => button.key === 'realign')!.loading).toBe(true);
		expect(buttons[1]!.disabled).toBe(true);
		// 预览数据还是上一轮的：此时应用会把旧标题写进库
		expect(buttons.find((button) => button.key === 'apply')!.disabled).toBe(true);
	});

	it('没有勾选任何变更时不能应用', () => {
		const buttons = describeSyncFooter({ ...base, step: 2, total: 0 });
		expect(buttons[3]!.content).toBe('应用 0 项');
		expect(buttons[3]!.disabled).toBe(true);
	});

	it('提交中禁用取消与上一步，避免响应写回已关闭的视图', () => {
		const buttons = describeSyncFooter({ ...base, step: 2, applying: true });
		expect(buttons[0]!.disabled).toBe(true);
		expect(buttons[1]!.disabled).toBe(true);
		expect(buttons[3]!.loading).toBe(true);
	});
});

describe('describeSearchProgress', () => {
	const base = {
		pages: 2,
		rows: 12,
		phase: 'search' as const,
		startedAt: 0,
		updatedAt: 0,
	};

	it('没有进度时不显示任何文案', () => {
		expect(describeSearchProgress(null)).toBe('');
	});

	it('单个关键词报到第几页，并给出已取回条数', () => {
		const text = describeSearchProgress({
			...base,
			keywords: [{ keyword: '进击的巨人', donePages: 1, pages: 3, rows: 12, done: false }],
		});
		expect(text).toContain('进击的巨人');
		expect(text).toContain('第 2/3 页');
		expect(text).toContain('已取回 12 条');
	});

	it('多个关键词并行时只报完成数', () => {
		const text = describeSearchProgress({
			...base,
			keywords: [
				{ keyword: 'A', donePages: 2, pages: 2, rows: 20, done: true },
				{ keyword: 'B', donePages: 0, pages: 2, rows: 0, done: false },
				{ keyword: 'C', donePages: 0, pages: 2, rows: 0, done: false },
			],
		});
		expect(text).toContain('3 个关键词');
		expect(text).toContain('1/3 完成');
	});

	it('已完成的页数越过配置页数时夹到末页', () => {
		const text = describeSearchProgress({
			...base,
			keywords: [{ keyword: 'A', donePages: 2, pages: 2, rows: 20, done: true }],
		});
		expect(text).toContain('第 2/2 页');
	});

	it('进入模型阶段后换成挑选文案', () => {
		const text = describeSearchProgress({
			...base,
			phase: 'model',
			keywords: [{ keyword: 'A', donePages: 2, pages: 2, rows: 20, done: true }],
		});
		expect(text).toContain('正在让模型挑选条目');
		expect(text).toContain('已取回 12 条');
	});
});
