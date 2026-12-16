/**
 * Bangumi 同步的编排层。
 *
 * 三段式，前两段都不写库：
 * 1. `runMatch`：搜索 + AI 季映射，得到「本地季 → 条目」的建议，等人工确认；
 * 2. `runPreview`：按确认后的映射拉详情与剧集，生成 changeSet，等人工确认；
 * 3. `applyChangeSet`：校验后写入，失败整次不落盘。
 *
 * 数据流的核心决定：**顺序由本地文件名决定，官方数据只提供标题与对应关系**。
 * 因此这里不把 Bangumi 的 `sort` 写进任何字段，落库的 `sort` 是 `1..N` 位置号。
 */
import { isUndefined } from '@wang-yige/utils';
import { Status } from '~shared/http-status';
import type { EpisodeKind } from '~shared/episode-kind';
import {
	BANGUMI_SEARCH_PAGE_SIZE,
	normalizeBangumiSearchPages,
	normalizeCustomKeywords,
	DEFAULT_BANGUMI_SEARCH_PAGES,
} from '~shared/bangumi-search';
import type { Series } from '~server/data/series';
import type { Season, SeasonProfilePatch, SeasonSlotInput } from '~server/data/season';
import type { Episode } from '~server/data/episode';
import { seriesTypes } from '~shared/series-types';
import { isWritableSeriesStatus } from '~shared/series-status';
import { ApiError } from '~server/src/error';
import { chatJson, extractJsonObject } from '../ai/client';
import { getAiConfig } from '../ai/config';
import { mapWithConcurrency } from '~server/src/utils/concurrency';
import { getBangumiConfig } from './config';
import { getSubject, getSubjectEpisodes, searchSubjects } from './client';
import type { SearchProgressEvent } from './progress';
import { alignByRules, collectOfficialEpisodes, orderLocalFiles } from './align';
import type { OfficialEpisode, OfficialPart } from './align';
import { parseEpisodeNumber } from '~shared/episode-number';
import { buildAlignMessages, buildMatchMessages, parseAlignResult, parseMatchResult } from './prompts';
import type { LocalSeasonSummary, MatchCandidate } from './prompts';
import { buildTagMessages, matchTagsByRules, parseTagResult } from './tags';
import type { BangumiEpisode, BangumiSubjectSummary } from './types';

/** 一个本地季的输入：数据层只负责提供集 id 与文件名，不在这里做任何推断 */
export interface LocalSeasonInput {
	seasonId: string;
	/**
	 * 这一季所属的系列 id。
	 *
	 * 合并组里成员系列的季有自己的目录与 `.img`，封面必须落到**自己**的系列，
	 * 不能统一放主系列——季图集引用是相对所属系列目录的。
	 */
	seriesId: string;
	/** 这一季所属系列的当前标题：确认页按系列分 tab 时做标签 */
	seriesTitle: string;
	/** 这一季所属系列的绝对路径：图片选择器按它拼 `.img` 的展示地址 */
	seriesPath: string;
	/**
	 * 这一季所属系列当前的主季（可能为空）。
	 *
	 * 合并组里每个系列各有自己的主季：确认页按系列分 tab 时要标出「与当前一致 / 将切换」，
	 * 不能拿主系列的主季当成所有成员的值。
	 */
	seriesMainSeasonId: string;
	/** 季目录名，UI 上显示为相对路径 */
	path: string;
	/** 当前季标题，预览里作为「修改前」展示 */
	title: string;
	episodes: Array<{ id: string; fileName: string; sort?: number; episodeNumber?: number }>;
}

/** 季与条目的确认结果 */
export interface SeasonMappingInput {
	seasonId: string;
	subjectIds: number[];
}

export interface MatchSeasonResult {
	seasonId: string;
	/** 当前季标题；为空时前端退回目录名 */
	title: string;
	path: string;
	fileCount: number;
	specialCount: number;
	sampleFiles: string[];
	/** AI 建议的季顺序，未给出时为 undefined */
	order?: number;
	/** AI 建议的条目 id */
	subjectIds: number[];
}

/** 一次搜索分页请求的原始记录：每个关键词每一页一条，未去重、未过滤，失败也会保留 */
export interface BangumiSearchRequest {
	keyword: string;
	/** 1-based 页序 */
	page: number;
	/** 请求的 offset（页序 × 页大小） */
	offset: number;
	ok: boolean;
	/** 上游返回的命中总数；失败时为 0 */
	total: number;
	/** 失败原因；成功时为空 */
	error?: string;
	/** 原始响应行，顺序与上游一致 */
	data: BangumiSubjectSummary[];
	/** 本次未请求上游、沿用前端回传的缓存页 */
	cached?: boolean;
}

/** 一个条目的详情与剧集请求的原始记录 */
export interface BangumiSubjectRequest {
	subjectId: number;
	ok: boolean;
	/** 失败原因；成功时为空 */
	error?: string;
	/** 原始详情响应；详情请求失败时为 null */
	detail: BangumiSubjectSummary | null;
	/** 原始剧集响应（未按 type 筛选）；请求失败时为空数组 */
	episodes: BangumiEpisode[];
	/** 本次未请求上游、沿用前端缓存的条目数据 */
	cached?: boolean;
}

/**
 * 前端回传的搜索页缓存。
 *
 * 重新匹配 / 重新对齐只需要带补充说明重走模型分析，Bangumi 数据沿用此前已经取回的那一份：
 * 同一关键词同一偏移命中缓存就不再请求上游，只有新增关键词、增加页数等缺失页才真正发请求。
 */
export interface BangumiSearchCachePage {
	keyword: string;
	offset: number;
	total: number;
	data: BangumiSubjectSummary[];
}

/** 前端回传的条目缓存：命中后跳过详情与剧集请求 */
export interface BangumiSubjectCacheEntry {
	subjectId: number;
	detail: BangumiSubjectSummary;
	episodes: BangumiEpisode[];
}

export interface MatchResult {
	seriesId: string;
	seriesName: string;
	seasons: MatchSeasonResult[];
	candidates: MatchCandidate[];
	/** 本次实际检索的关键词与每个关键词翻页数，供界面核对请求数据 */
	keywords: string[];
	pages: number;
	/** 每个关键词每一页的原始搜索响应（含重复、未选中与失败的请求） */
	searchRequests: BangumiSearchRequest[];
	notes: string;
	warnings: string[];
}

export interface PreviewEpisode {
	episodeId: string;
	fileName: string;
	/** 落库位置，从 1 开始 */
	position: number;
	/** 官方播出序号；勾选该集后写为独立集数数字 */
	officialSort: number | null;
	kind: EpisodeKind | 'unmatched';
	/** 写入的标题；未匹配时为文件名去扩展名；合并集为 AI 合并后的标题 */
	title: string;
	/** 官方标题，未匹配时为空；合并集为各集标题的拼接 */
	officialTitle: string;
	/** 合并集覆盖的集数，0 表示普通文件 */
	coveredCount: number;
	/** 合并集覆盖的各集标题，按播出顺序；普通文件为空数组 */
	coveredTitles: string[];
	/**
	 * 合并集的结束集号：与 `officialSort` 组成「第 1-3 集」这样的区间标签。
	 *
	 * `null` 表示单集，或者覆盖的官方集不连续——那时给区间会凭空多出没被装进去的集。
	 */
	episodeNumberEnd: number | null;
}

/**
 * 季资料预览。
 *
 * 与 `PreviewSeries` 同构，但数据只来自该季绑定的条目：未绑定条目的季不会进入
 * 预览（前端只给它「并入」选择器），所以 `PreviewSeason.profile` 总是有值。
 */
export interface PreviewSeasonProfile {
	title: string;
	description: string;
	date: [number, number] | null;
	/** 0 = 无法从官方剧集推导，写入时视为「不修改」 */
	status: number;
	types: number[];
	typesMatched: string[];
	typesUnmatched: string[];
}

export interface PreviewSeason {
	seasonId: string;
	/**
	 * 该季所属的系列 id（合并组里常见是成员系列）。
	 *
	 * 前端据此把封面下载到正确的系列目录：`apply` 校验季图集时问的是**季自己的系列**，
	 * 一律下到主系列会让成员季的引用在它自己的 `.img` 里找不到。
	 */
	seriesId: string;
	/** 该季所属系列当前标题：确认页按系列分 tab 时做标签 */
	seriesTitle: string;
	/** 该季所属系列的绝对路径：图片选择器列「已有图片」时按它拼地址 */
	seriesPath: string;
	/** 该季所属系列当前的主季（可能为空）：确认页每个系列各选各的 */
	seriesMainSeasonId: string;
	path: string;
	fromTitle: string;
	title: string;
	/** 规则对齐 / AI 对齐 / 存在未匹配文件 */
	alignment: 'rule' | 'ai' | 'partial';
	episodes: PreviewEpisode[];
	missing: Array<{ kind: 'main' | 'special'; sort: number; title: string }>;
	notes: string[];
	warnings: string[];
	/** 该季绑定条目的资料，确认页第 2 步据此展示「当前 → 改为」 */
	profile: PreviewSeasonProfile;
	/**
	 * 该季绑定的条目（有序，首个为主条目）。
	 *
	 * 确认页的图片选择器要按节点列出「这一季的条目封面」，光有季 id 无法从
	 * `subjects[]` 反查——split cour 的一季对应多个条目，对应关系只在映射里。
	 */
	subjectIds: number[];
}

/**
 * 预览里可下载封面的条目。
 *
 * 只保留尺寸与名字：确认页选中后只记录 `subjectId + size`，真正的下载在
 * 用户点「开始同步」时由 `/images/download` 完成，预览阶段不产生任何写操作。
 */
/** 条目剧集的原始行（未按 type 筛选），供同步时查看请求数据与填写补充说明 */
export interface PreviewSubjectEpisode {
	id: number;
	/** 0 本篇 / 1 特别篇 / 2 OP / 3 ED / 4 PV / 5 MAD / 6 其他 */
	type: number;
	sort: number;
	name: string;
	nameCn: string;
	airdate: string;
}

/** 预览里可下载封面的条目；同时带回接口返回的原文摘要与原始剧集行 */
export interface PreviewSubject {
	subjectId: number;
	name: string;
	nameCn: string;
	/** 各尺寸的图片地址；上游缺失某一档时该字段为空 */
	images: Partial<Record<'large' | 'common' | 'medium' | 'small', string>>;
	/** 平台（TV / OVA / 剧场版…），决定条目是否作为正片参与排序 */
	platform: string;
	date: string;
	/** 本篇话数 */
	eps: number;
	/** 官方总话数 */
	totalEpisodes: number;
	tags: Array<{ name: string; count: number }>;
	metaTags: string[];
	summary: string;
	episodes: PreviewSubjectEpisode[];
}

export interface PreviewResult {
	seriesId: string;
	seasons: PreviewSeason[];
	/** 本次涉及的全部条目，按首次出现的顺序 */
	subjects: PreviewSubject[];
	/** 每个被请求条目的详情与全部原始剧集（含未参与当前季对齐的条目、失败请求） */
	subjectRequests: BangumiSubjectRequest[];
	warnings: string[];
}

/** 应用时前端回传的结构；字段缺省表示不修改 */
export interface ApplyInput {
	series?: {
		/**
		 * 系列标题。
		 *
		 * 由用户在确认页自己填写/修改，写系列自身：标题与季标题互相独立，
		 * 既不参与主季投影，也不从条目标题自动推断。缺省表示不修改。
		 */
		title?: string;
		/** 主节点图集（有序，`.img/x.jpg`）；提供即覆盖，空数组表示清空 */
		images?: string[];
		/**
		 * 用户选定的主季：系列资料（简介/日期/类型/状态）从这一季投影。
		 *
		 * 缺省表示不修改。只在确认页选了一季才提交——同步本身不再自动决定主季，
		 * 唯一季由界面默认选中，等价于「同步完就用它」。
		 */
		mainSeasonId?: string;
	};
	/**
	 * 成员系列自己的字段：标题、主节点图集与主季。
	 *
	 * 合并组里每个系列都有独立的一份库文件与 `.img`。只写主系列时，成员在**取消合并后**
	 * 就没有自己的标题/封面可展示——它的系列资料从来没被同步过。所以成员的标题与封面
	 * 也由确认页各自提交，主系列走上面的 `series`，这里只放被合并的成员系列。
	 */
	memberSeries?: Array<{
		seriesId: string;
		/** 该系列自己的标题；缺省表示不修改 */
		title?: string;
		/** 该系列主节点图集（有序，`.img/x.jpg`）；提供即覆盖，空数组表示清空 */
		images?: string[];
		/** 该系列自己选的主季；缺省表示不修改 */
		mainSeasonId?: string;
	}>;
	seasons?: Array<{
		seasonId: string;
		title?: string;
		description?: string;
		date?: { year: number; month: number } | null;
		/** 0 = 清除季状态（回到未设置） */
		status?: number;
		types?: number[];
		/** 绑定条目的完整列表（有序，首个为主条目）；空数组 = 解绑 */
		subjectIds?: number[];
		/** 是否作为独立条目展示；缺省表示不修改归属 */
		asEntry?: boolean;
		/** 仅在 `asEntry === false` 时有效；`asEntry === true` 时由数据层清空 */
		hostSeasonId?: string;
		/** 该季图集（有序）；提供即覆盖，空数组表示解绑 */
		images?: string[];
		order?: string[];
		episodes?: Array<{
			episodeId: string;
			title: string;
			kind?: EpisodeKind;
			/** `null` 表示清空集数数字（对不上的额外视频）；缺省表示不改 */
			episodeNumber?: number | null;
			/** 合并集的结束集号；缺省表示单集，会清掉该集已有的区间 */
			episodeNumberEnd?: number;
		}>;
	}>;
}

export interface ApplyResult {
	/**
	 * 本次写入的系列字段：`title`（主系列标题）、`images`（主节点图集）、
	 * `mainSeasonId`（主系列的主季）、`memberTitle` / `memberImages`（成员系列自己的
	 * 标题与图集）、`memberMainSeasonId`（成员系列各自的主季）。
	 */
	series: string[];
	seasons: Array<{
		seasonId: string;
		title: boolean;
		order: number;
		episodes: number;
		/** 本次写入的季资料字段（`title` / `description` / `date` / `status` / `types` / `subjectIds`） */
		profile: string[];
		/** 覆盖后的季图集张数；未提交 `images` 时为 `0` */
		images: number;
		/** 本次是否改写了条目归属 */
		entry: boolean;
	}>;
}

/**
 * 季级预览的返回形状。
 *
 * `PreviewResult.series` 对季级同步没有意义（这一季的条目资料不会被写进系列），
 * 留在响应里只会让调用方以为「顺手也能写系列」。所以季级接口只返回这一季。
 */
export interface SeasonPreviewResult {
	seasonId: string;
	season: PreviewSeason;
	/** 这一季绑定条目的封面；季级图片选择器只列这些 */
	subjects: PreviewSubject[];
	/** 每个被请求条目的详情与全部原始剧集 */
	subjectRequests: BangumiSubjectRequest[];
	warnings: string[];
}

/** 从整份预览里取出季级接口要的那一季；缺失说明请求的季不在本次映射里。 */
export function pickSeasonPreview(result: PreviewResult, seasonId: string): SeasonPreviewResult {
	const season = result.seasons.find((item) => item.seasonId === seasonId);
	if (!season) {
		throw new ApiError(Status.Failed, `预览结果里没有季 ${seasonId}`);
	}
	// 只返回这一季的条目：季级同步的图片选择器不该看到同系列其它季的封面
	const own = new Set(season.subjectIds);
	return {
		seasonId,
		season,
		subjects: result.subjects.filter((subject) => own.has(subject.subjectId)),
		subjectRequests: result.subjectRequests,
		warnings: result.warnings,
	};
}

/**
 * 读取合并组（主系列 + 被合并系列）的季与集。
 *
 * 只提供 id 与文件名：顺序、分类都在整合层按文件名推导，
 * 数据层不参与任何「哪一集是第几集」的判断。
 *
 * 成员系列的季在 `path` 前带上系列名：主系列与成员可能有同名季目录（都叫「正片」），
 * 不带来源时界面上分不出是哪一个，模型也无法据此对齐。
 */
export async function readLocalSeasons(group: Series[]): Promise<LocalSeasonInput[]> {
	const result: LocalSeasonInput[] = [];
	for (const [index, series] of group.entries()) {
		// 数据层的字段 getter 都是 Promise，漏 await 会拼出 `[object Promise]`
		const prefix = index === 0 ? '' : await series.title;
		for (const season of await series.seasons) {
			const input = await readSeasonInput(season);
			result.push({ ...input, path: prefix ? `${prefix} / ${input.path}` : input.path });
		}
	}
	return result;
}

/**
 * 只读一个季的输入（季级同步用）。
 *
 * `path` 只取季目录名、不带系列前缀：季级同步的范围就是这一季，不存在「两个系列都有
 * 一个叫正片的季」这种歧义，加前缀反而会让界面与提示词里出现一条无用的来源信息。
 */
export async function readSeasonInput(season: Season): Promise<LocalSeasonInput> {
	return {
		seasonId: await season.id,
		seriesId: season.getSeries().getSeriesId(),
		seriesTitle: await season.getSeries().title,
		seriesPath: season.getSeries().getDirectory(),
		seriesMainSeasonId: (await season.getSeries().mainSeasonId) ?? '',
		path: season.getSeasonName(),
		title: await season.title,
		episodes: await Promise.all(
			(await season.episodes).map(async (episode) => ({
				id: await episode.id,
				fileName: episode.getEpisodeName(),
				sort: await episode.sort,
				episodeNumber: await episode.episodeNumber,
			})),
		),
	};
}

/** Bangumi 的 summary 里带 BBCode 风格的引用块，去掉后才是可读描述 */
export function stripSummary(summary?: string) {
	if (!summary) {
		return '';
	}
	const lines = summary
		.replace(/\[url=[^\]]*\]/gi, '')
		.replace(/\[\/url\]/gi, '')
		.split('\n')
		.map((line) => line.trim());
	return lines.filter((line) => line && !/^[=\-—]{3,}$/.test(line)).join('\n');
}

/** `2021-01-10` → `[2021, 1]`；无法解析时返回 null，不猜年份 */
export function parseDate(value?: string): [number, number] | null {
	const match = value?.match(/^(\d{4})-(\d{2})/);
	if (!match) {
		return null;
	}
	const year = Number(match[1]);
	const month = Number(match[2]);
	if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12 || year < 1900) {
		return null;
	}
	return [year, month];
}

/**
 * 由剧集播出日期推导系列状态。
 *
 * 用官方剧集而不是本地文件：本地文件可能缺集，状态描述的是作品本身。
 * 全部集都没有日期时返回 0（未设置），不猜。
 */
export function deriveStatus(episodes: BangumiEpisode[], today = new Date()): { status: number; reason: string } {
	const dates = episodes
		.map((episode) => episode.airdate)
		.filter((value): value is string => Boolean(value))
		.map((value) => Date.parse(value))
		.filter((value) => Number.isFinite(value));
	if (!dates.length) {
		return { status: 0, reason: '官方剧集没有播出日期' };
	}
	const first = Math.min(...dates);
	const last = Math.max(...dates);
	const now = today.getTime();
	if (first > now) {
		return { status: 4, reason: '首播日期在未来' };
	}
	if (last > now) {
		return { status: 2, reason: '仍有未播出的集' };
	}
	return { status: 3, reason: '全部剧集已播出' };
}

/** 本地文件名摘要，供季映射使用；不传完整列表，控制输入体积 */
export function summarizeSeason(season: LocalSeasonInput, alias: string): LocalSeasonSummary {
	const files = orderLocalFiles(season.episodes.map((episode) => episode.fileName));
	const unnumbered = files.filter((fileName) => isUndefined(parseEpisodeNumber(fileName)));
	return {
		alias,
		relativePath: season.path,
		fileCount: season.episodes.length,
		specialCount: unnumbered.length,
		sampleFiles: [...files.slice(0, 2), ...files.slice(-1)],
	};
}

/**
 * 合并集覆盖到的结束集号。
 *
 * 只有覆盖的官方集是**连续整数**时才给区间：模型偶尔会把 1、2、4 塞进同一个文件，
 * 这时写「1-4」会凭空多出一集没装进去的内容，宁可只显示起始集号。
 * 起始集号取 `officialSort`（模型给的第一集），结束值必须严格大于它。
 */
function mergedNumberEnd(covered: OfficialEpisode[], start: number): number | null {
	if (covered.length < 2) {
		return null;
	}
	const sorts = [...covered].map((episode) => episode.sort).sort((a, b) => a - b);
	const contiguous = sorts.every((value, index) => index === 0 || value === sorts[index - 1]! + 1);
	const end = sorts[sorts.length - 1]!;
	return contiguous && end > start ? end : null;
}

/**
 * 生成单季预览。
 *
 * 文件与官方剧集的对应关系以 AI 分析结果为准（`aiAlign`）；只有模型调用失败、
 * 没返回有效映射时 `runPreview()` 才不传 `aiAlign`，退回规则能确证的部分
 * （见 `alignByRules`）。未匹配的文件保留在列表末尾并带原文件名标题，不会被静默丢弃。
 *
 * 不含 `profile`：季资料要读条目详情，由 `runPreview()` 补齐。
 */
export function buildSeasonPreview(
	season: LocalSeasonInput,
	official: OfficialEpisode[],
	aiAlign?: Map<string, OfficialEpisode | null>,
	aiMerged?: Map<string, OfficialEpisode[]>,
	aiTitles?: Map<string, string>,
	aiKinds?: Map<string, EpisodeKind>,
	aiNumbers?: Map<string, number>,
): Omit<PreviewSeason, 'profile' | 'subjectIds' | 'seriesId' | 'seriesTitle' | 'seriesPath' | 'seriesMainSeasonId'> {
	const byFileName = new Map(season.episodes.map((episode) => [episode.fileName, episode.id]));
	const files = season.episodes.map((episode) => episode.fileName);
	const ordered = orderLocalFiles(files);
	const ruled = alignByRules(ordered, official);
	// 有有效 map 就完全采用模型结论，连「整季都判无对应」也不再用规则补配对
	const aiApplied = Boolean(aiAlign && aiAlign.size);
	const mergedMap = aiApplied ? aiMerged : void 0;
	const titlesMap = aiApplied ? aiTitles : void 0;

	let assignments = ruled.assignments;
	let alignment: PreviewSeason['alignment'] = 'rule';
	const notes = aiApplied ? [] : [...ruled.notes];
	const warnings: string[] = [];

	if (aiApplied) {
		assignments = new Map();
		for (const [fileName, episode] of aiAlign!) {
			if (episode) {
				assignments.set(fileName, episode);
			}
		}
		alignment = 'ai';
		notes.push('文件与官方剧集的对应关系由 AI 分析确认');
	} else if (!ruled.resolved) {
		notes.push(`规则只确证了 ${ruled.assignments.size} 个文件：${ruled.reason}；其余请手动确认`);
		alignment = 'partial';
	}

	const episodes: PreviewEpisode[] = ordered.map((fileName, index) => {
		const episode = assignments.get(fileName);
		const episodeId = byFileName.get(fileName);
		const covered = mergedMap?.get(fileName) ?? [];
		const coveredTitles = covered.map((item) => item.title);
		if (!episodeId) {
			// 数据层的集列表与文件列表不一致属于内部错误，宁可中止也不写出错位的排序
			throw new ApiError(Status.InternalServerError, `文件 ${fileName} 没有对应的集记录，请先刷新系列`);
		}
		if (!episode) {
			return {
				episodeId,
				fileName,
				position: index + 1,
				officialSort: null,
				kind: 'unmatched',
				title: fileName.replace(/\.[^.]+$/, ''),
				officialTitle: '',
				coveredCount: 0,
				coveredTitles: [],
				episodeNumberEnd: null,
			};
		}
		const merged = coveredTitles.length > 1;
		const fallback = episode.title || fileName.replace(/\.[^.]+$/, '');
		/*
		 * 集类型可由补充说明交给模型改写（`kinds`），不改变官方顺序依据。
		 * 只有正片才写集数数字：特别篇 / OVA / 剧场版等各有自己的编号体系（常从 0/1
		 * 重数），把它们的 `sort` 落库会与正片集号撞车，`episodeNumber` 留空清掉旧值。
		 *
		 * 补充说明明确要求指定集数（如「序章集数标为第0集」）时，模型用 `numbers`
		 * 返回覆盖值：它是用户对默认口径的显式覆盖，可让非正片写 0 等数字；只在 AI
		 * 生效时应用，未对应的文件在解析阶段已丢弃。
		 */
		const kind = (aiApplied ? aiKinds?.get(fileName) : void 0) ?? episode.kind;
		const isMain = kind === 'main';
		const numberOverride = aiApplied ? aiNumbers?.get(fileName) : void 0;
		const officialSort = !isUndefined(numberOverride) ? numberOverride : isMain ? episode.sort : null;
		return {
			episodeId,
			fileName,
			position: index + 1,
			officialSort,
			kind,
			// 合并标题由模型给出；没给时用首集标题，留给人工在预览里确认
			title: merged ? (titlesMap?.get(fileName) ?? fallback) : fallback,
			officialTitle: merged ? coveredTitles.join(' / ') : episode.title,
			coveredCount: merged ? coveredTitles.length : 0,
			coveredTitles: merged ? coveredTitles : [],
			// 显式指定的集号不推断区间：起点由说明决定，不能按官方 sort 拼出错误区间
			episodeNumberEnd:
				merged && isMain && isUndefined(numberOverride) ? mergedNumberEnd(covered, episode.sort) : null,
		};
	});
	// 官方统一顺序按文件名反查：未匹配的文件不在表里
	const orderByFile = new Map<string, number>();
	for (const [fileName, episode] of assignments) {
		orderByFile.set(fileName, episode.order);
	}
	/*
	 * 先按「有效集数」分组：有集数的在前并按集数升序，没有集数的排后依次排列。
	 *
	 * 有效集数是本季实际会写出的集号（`officialSort`：正片官方 `sort`，或补充说明经
	 * `numbers` 指定的数字）。序章等被指定为第 0 集的特别篇因此排到正片之前；没有集数
	 * 的特别篇 / OVA / 剧场版等按官方统一顺序（`order`：正片特别篇 → 独立条目）依次排，
	 * 未匹配的文件（NCOP、花絮、文件名带噪点的额外视频）没有 `order`，排在最后并保持
	 * 文件名顺序。同集数时按官方 `order` 保序，避免 split cour 或重复指定时顺序不稳定。
	 *
	 * 这里不按 `insertEpisodeNumbers()` 算位置：那套规则会把「本地原有的集号」
	 * 一起排进来，对不上的文件如果之前被写过数字，就会插在正片中间。
	 */
	const orderOf = (fileName: string) => orderByFile.get(fileName) ?? Number.MAX_SAFE_INTEGER;
	episodes.sort((a, b) => {
		const aMissing = a.officialSort === null;
		const bMissing = b.officialSort === null;
		if (aMissing !== bMissing) {
			return Number(aMissing) - Number(bMissing);
		}
		if (!aMissing && !bMissing) {
			return a.officialSort! - b.officialSort! || orderOf(a.fileName) - orderOf(b.fileName);
		}
		return orderOf(a.fileName) - orderOf(b.fileName);
	});
	episodes.forEach((episode, index) => {
		episode.position = index + 1;
	});

	if (episodes.some((episode) => episode.kind === 'unmatched')) {
		alignment = 'partial';
		warnings.push('存在未对应到官方剧集的文件，已排在正片之后并保留文件名，请手动确认');
	}

	// missing 按最终采用的对应关系重算：AI 生效时规则结论已作废，不能沿用它的 missing
	const usedIds = new Set([...assignments.values()].map((episode) => episode.episodeId));
	const missing = official
		.filter((episode) => episode.kind === 'main' && !usedIds.has(episode.episodeId))
		.map((episode) => ({ kind: 'main' as const, sort: episode.sort, title: episode.title }));

	return {
		seasonId: season.seasonId,
		path: season.path,
		fromTitle: season.title,
		title: season.title,
		alignment,
		episodes,
		missing,
		notes,
		warnings,
	};
}

/** 匹配候选去重并按首播日期排序，同时出现的条目顺序会影响 split cour 的拼接 */
export function normalizeCandidates(rows: BangumiSubjectSummary[]): MatchCandidate[] {
	const seen = new Set<number>();
	const result: MatchCandidate[] = [];
	for (const row of rows) {
		if (seen.has(row.id)) {
			continue;
		}
		seen.add(row.id);
		result.push({
			id: row.id,
			name: row.name,
			nameCn: row.name_cn,
			date: row.date,
			eps: row.eps,
			platform: row.platform,
		});
	}
	return result.sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '') || a.id - b.id);
}

/** 文本归一化：只用于相关度打分，不参与任何落库判断 */
function normalizeForMatch(value: string) {
	return value
		.toLowerCase()
		.replace(/[\s\p{P}\p{S}]/gu, '')
		.trim();
}

/**
 * 送给模型的候选上限。
 *
 * 单关键词时永远够用：一个关键词最多取回「页大小 × 页数」条，去重后只会更少，
 * 因此正常路径一条都不裁，提示词与加多关键词之前逐字一致。
 *
 * 多关键词时上限不跟着翻倍：候选是**并集**，三个词就是三倍体积，而模型要挑的仍是
 * 同一批季。超出上限的部分按「标题与关键词的相关度」排序后截断，同分保持原有日期顺序；
 * 被截掉的候选仍然留在界面下拉里，用户可手动选——不裁界面，只裁提示词。
 *
 * @param keywords 本次实际搜过的关键词（主系列标题在前，成员标题与自义词在后）
 * @param pages 每个关键词翻了几页，用来算「单关键词预算」
 */
export function limitPromptCandidates(
	candidates: MatchCandidate[],
	keywords: string[],
	pages: number,
): { candidates: MatchCandidate[]; dropped: number } {
	// 先按 id 去重：多关键词命中同一条目是常态，重复项进提示词只是白付 token
	const seen = new Set<number>();
	const unique = candidates.filter((candidate) => {
		if (seen.has(candidate.id)) {
			return false;
		}
		seen.add(candidate.id);
		return true;
	});
	const limit = BANGUMI_SEARCH_PAGE_SIZE * normalizeBangumiSearchPages(pages);
	if (unique.length <= limit) {
		return { candidates: unique, dropped: 0 };
	}
	const needles = [...new Set(keywords.map(normalizeForMatch).filter(Boolean))];
	const scored = unique.map((candidate, index) => {
		const names = [normalizeForMatch(candidate.name), normalizeForMatch(candidate.nameCn)];
		let score = 0;
		for (const needle of needles) {
			for (const name of names) {
				if (!name || !needle) {
					continue;
				}
				if (name === needle) {
					score += 3;
				} else if (name.includes(needle) || needle.includes(name)) {
					score += 2;
				}
			}
		}
		return { candidate, index, score };
	});
	scored.sort((left, right) => right.score - left.score || left.index - right.index);
	return {
		candidates: scored.slice(0, limit).map((item) => item.candidate),
		dropped: unique.length - limit,
	};
}

/** 按首播日期给条目排序，保证 split cour 的 partIndex 与播出顺序一致 */
export function orderSubjects(subjectIds: number[], details: Map<number, BangumiSubjectSummary>) {
	return [...subjectIds].sort((a, b) => {
		const left = details.get(a)?.date ?? '';
		const right = details.get(b)?.date ?? '';
		return left.localeCompare(right) || a - b;
	});
}

/** 把多个条目的剧集拼成官方序列；条目平台用于区分正片条目与 OVA/剧场版等独立条目 */
export function buildOfficial(
	orderedIds: number[],
	episodesBySubject: Map<number, BangumiEpisode[]>,
	details?: Map<number, BangumiSubjectSummary>,
): OfficialPart[] {
	return orderedIds.map((subjectId, index) => ({
		subjectId,
		partIndex: index,
		platform: details?.get(subjectId)?.platform,
		episodes: episodesBySubject.get(subjectId) ?? [],
	}));
}

/**
 * 搜索页缓存的键：关键词 + offset。
 *
 * 页大小是项目固定常量（请求的 `limit` 不变），offset 唯一决定页序；换关键词或改页大小
 * 都会落到不同键上，不会读到旧尺寸或别的词的页。
 */
export function searchPageCacheKey(keyword: string, offset: number) {
	return `${keyword}|${offset}`;
}

/**
 * 归一化前端回传的搜索页缓存。
 *
 * 只认形状完整的成功页：关键词非空、offset 为非负整数、total 为非负数、data 里每行
 * 至少有 id 与 name。非法项丢弃而不是整次报错——那一页会按正常流程重新请求上游，
 * 不能因为前端缓存脏了一条就拦下整次匹配。
 */
export function normalizeSearchCache(value: unknown): Map<string, BangumiSearchCachePage> {
	const map = new Map<string, BangumiSearchCachePage>();
	if (!Array.isArray(value)) {
		return map;
	}
	for (const raw of value) {
		if (!raw || typeof raw !== 'object') {
			continue;
		}
		const item = raw as Partial<BangumiSearchCachePage>;
		if (typeof item.keyword !== 'string') {
			continue;
		}
		const keyword = item.keyword.trim();
		if (!keyword) {
			continue;
		}
		const { offset, total } = item;
		if (typeof offset !== 'number' || !Number.isInteger(offset) || offset < 0) {
			continue;
		}
		if (typeof total !== 'number' || !Number.isFinite(total) || total < 0) {
			continue;
		}
		if (!Array.isArray(item.data)) {
			continue;
		}
		const data: BangumiSubjectSummary[] = [];
		let valid = true;
		for (const row of item.data) {
			if (!row || typeof row !== 'object') {
				valid = false;
				break;
			}
			const candidate = row as Partial<BangumiSubjectSummary>;
			if (
				typeof candidate.id !== 'number' ||
				!Number.isInteger(candidate.id) ||
				candidate.id <= 0 ||
				typeof candidate.name !== 'string'
			) {
				valid = false;
				break;
			}
			data.push({
				...(row as BangumiSubjectSummary),
				name_cn: typeof candidate.name_cn === 'string' ? candidate.name_cn : '',
			});
		}
		if (!valid) {
			continue;
		}
		map.set(searchPageCacheKey(keyword, offset), { keyword, offset, total, data });
	}
	return map;
}

/**
 * 归一化前端回传的条目缓存。
 *
 * 只复用之前确实成功的条目（非动画、详情不对应、剧集字段残缺的项都忽略并重新请求）；
 * 非法项不会让整次预览失败。`subjectId` 是键，一条只保留最后出现的版本。
 */
export function normalizeSubjectCache(value: unknown): Map<number, BangumiSubjectCacheEntry> {
	const map = new Map<number, BangumiSubjectCacheEntry>();
	if (!Array.isArray(value)) {
		return map;
	}
	for (const raw of value) {
		if (!raw || typeof raw !== 'object') {
			continue;
		}
		const item = raw as { subjectId?: unknown; detail?: unknown; episodes?: unknown };
		const subjectId = item.subjectId;
		if (typeof subjectId !== 'number' || !Number.isInteger(subjectId) || subjectId <= 0) {
			continue;
		}
		if (!item.detail || typeof item.detail !== 'object') {
			continue;
		}
		const detailSource = item.detail as Partial<BangumiSubjectSummary>;
		// 只复用动画条目：非动画在 `loadSubjects()` 里本来就会失败，不该被缓存带过校验
		if (detailSource.id !== subjectId || typeof detailSource.name !== 'string' || detailSource.type !== 2) {
			continue;
		}
		if (!Array.isArray(item.episodes)) {
			continue;
		}
		const episodes: BangumiEpisode[] = [];
		let valid = true;
		for (const rawEpisode of item.episodes) {
			if (!rawEpisode || typeof rawEpisode !== 'object') {
				valid = false;
				break;
			}
			const episode = rawEpisode as Partial<BangumiEpisode>;
			if (
				typeof episode.id !== 'number' ||
				typeof episode.type !== 'number' ||
				typeof episode.sort !== 'number' ||
				!Number.isFinite(episode.sort)
			) {
				valid = false;
				break;
			}
			episodes.push(rawEpisode as BangumiEpisode);
		}
		if (!valid) {
			continue;
		}
		const detail: BangumiSubjectSummary = {
			...(item.detail as BangumiSubjectSummary),
			name_cn: typeof detailSource.name_cn === 'string' ? detailSource.name_cn : '',
		};
		map.set(subjectId, { subjectId, detail, episodes });
	}
	return map;
}

/** 拉取条目详情与剧集；任一条目失败时明确报错，不生成半套映射 */
export async function loadSubjects(
	subjectIds: number[],
	onRequest?: (request: BangumiSubjectRequest) => void,
	cached?: Map<number, BangumiSubjectCacheEntry>,
) {
	const { concurrency } = await getBangumiConfig();
	// 条目之间并行：一个系列常映射到多季，每季又是「详情 + 剧集（可能翻页）」两次以上请求，
	// 串行时总耗时是条目数 × 单次延迟。单个条目内部仍串行——剧集分页依赖 offset，并行无意义。
	const entries = await mapWithConcurrency(subjectIds, concurrency, async (id) => {
		// 前端已经持有该条目的详情与全部剧集时直接复用，不重复请求 Bangumi
		const hit = cached?.get(id);
		if (hit) {
			onRequest?.({ subjectId: id, ok: true, detail: hit.detail, episodes: hit.episodes, cached: true });
			return { id, detail: hit.detail, episodes: hit.episodes };
		}
		let detail: BangumiSubjectSummary | null = null;
		try {
			detail = await getSubject(id);
			if (!detail) {
				throw new ApiError(Status.NotFound, `Bangumi 条目 ${id} 不存在`);
			}
			if (detail.type !== 2) {
				throw new ApiError(Status.Failed, `Bangumi 条目 ${id} 不是动画（type=${detail.type}）`);
			}
			const episodes = await getSubjectEpisodes(id);
			onRequest?.({ subjectId: id, ok: true, detail, episodes });
			return { id, detail, episodes };
		} catch (error) {
			onRequest?.({ subjectId: id, ok: false, error: describeFailure(error), detail, episodes: [] });
			throw error;
		}
	});

	const details = new Map<number, BangumiSubjectSummary>();
	const episodes = new Map<number, BangumiEpisode[]>();
	for (const entry of entries) {
		details.set(entry.id, entry.detail);
		episodes.set(entry.id, entry.episodes);
	}
	return { details, episodes };
}

/**
 * 把官方剧集转成空集占位（正片）。
 *
 * 集号取官方 `sort`：单条目时就是官方集号，`sort=0` 的第 0 话也保留；一个季绑定多个条目
 * （split cour）时，后一个条目的 `sort` 从 1 重新数，会与前一个条目撞车——这里按播出顺序
 * 递推成连续集号，保证季内唯一。特别篇不占位：它没有稳定位置，也不属于「这一季缺了第几集」。
 *
 * **不猜**：只对 Bangumi 实际存在的剧集建占位，条目说 12 集就 12 个，不按集数估算。
 */
export function numberOfficialSlots(official: OfficialEpisode[]): SeasonSlotInput[] {
	const rows: SeasonSlotInput[] = [];
	let last = -1;
	for (const episode of official) {
		if (episode.kind !== 'main') {
			continue;
		}
		let number = Number.isInteger(episode.sort) ? episode.sort : Math.floor(episode.sort);
		if (!Number.isFinite(number) || number < 0) {
			continue;
		}
		if (number <= last) {
			number = last + 1;
		}
		last = number;
		rows.push({ number, title: episode.title, kind: 'main' });
	}
	return rows;
}

/**
 * 按绑定的条目算出这一季应有的剧集位置。
 *
 * 与预览共用同一套「条目排序 → 剧集拼接」，所以预览里看到的缺集与真正补出来的占位一致。
 */
export async function buildSeasonSlotRows(subjectIds: number[]): Promise<SeasonSlotInput[]> {
	const { details, episodes } = await loadSubjects(subjectIds);
	const ordered = orderSubjects(subjectIds, details);
	return numberOfficialSlots(collectOfficialEpisodes(buildOfficial(ordered, episodes, details)));
}

/**
 * 用户补充说明的归一化。
 *
 * 只有一个入口：`match` 与 `preview` 都要「trim 后为空等于没填」这套判断，
 * 分散在控制器里写两遍会让「空字符串要不要算提示」出现两种答案。
 */
export function normalizeHint(value?: string | null) {
	const text = value?.trim();
	return text ? text : void 0;
}

/**
 * 搜索关键词：主系列的标题，外加显式加进来的标题。
 *
 * 目录名**不参与**：它与标题绝大多数时候只差一个标点、全角半角或缩写，搜回来的是同一批
 * 候选，却让请求数（关键词数 × 页数）直接翻倍。真正需要按目录名搜的情况（标题被换成
 * 中文译名、目录留的是日文原名）让用户在「自定义关键词」里补一个就行。
 */
export function buildKeywords(seriesTitle: string, extraTitles: string[] = []) {
	return [...new Set([seriesTitle, ...extraTitles].map((value) => value.trim()).filter(Boolean))];
}

/**
 * 实际用于搜索的关键词。
 *
 * **默认只有一个：主系列标题**（标题为空时退回目录名，解析阶段已把标题回填成目录名，
 * 这一层只是兜底）。合并成员的名字绝大多数时候只是重复消耗——它们和主系列同名或只差
 * 一个后缀，搜回来的候选基本一致，却要多付每关键词 × 页数的请求与候选 token。
 *
 * 但成员并不总是同义：续作换了名字、OVA 是独立条目时，不搜就真的搜不到。所以由用户
 * **逐个勾选**要加进来的成员标题，而不是一个「全加」开关。`selectedMembers` 会与
 * 真实的成员标题求交集：未知字符串直接忽略，避免前端传错词把搜索范围带偏。
 */
export function resolveSearchKeywords(
	seriesTitle: string,
	seriesName: string,
	memberTitles: string[],
	selectedMembers: string[] = [],
	customKeywords: string[] = [],
) {
	const allowed = new Set(memberTitles.map((value) => value.trim()).filter(Boolean));
	const picked = selectedMembers.map((value) => value.trim()).filter((value) => allowed.has(value));
	// 自定义关键词不参与白名单：它们就是用户为了让正片/剧场版各自命中而手输的词，
	// 只做长度与条数归一化。与标题重复的词由 `buildKeywords()` 去重。
	return buildKeywords(seriesTitle.trim() || seriesName.trim(), [...picked, ...customKeywords]);
}

/**
 * 拉取单个关键词的候选项。
 *
 * 页大小是本项目固定的 `limit`，所以 `offset` 按**页号 × 页大小**推进，不依赖上一页
 * 实际返回的条数：条数与步长必须绑在一起，否则上游多给或少给一条，下一页就会跳着取。
 * 翻页必须串行——并行发出去的请求不知道彼此取到哪。
 * 三个提前停止条件——空页、命中总数已取完、页数用完。末页判定优先用上游给的 `total`；
 * 只有上游不报总数时才退回「不足一页」——`total` 已知时即使某一页返回得偏少也继续翻，
 * 不会因为上游一次少给几条就静默少取候选。
 * 硬翻下一页只会多一次必然为空的请求（也更容易触发上游限流）。
 *
 * `fetchPage` 只为测试注入：真实路径永远是默认值，不让调用方自定义请求。
 * `onPage` 是进度回调：每查完一页报一次（含是否已到末页），给前端的「第几页」用。
 */
export async function collectSubjectPages(
	keyword: string,
	pages: number,
	fetchPage: typeof searchSubjects = searchSubjects,
	onPage?: (donePages: number, rows: number, done: boolean) => void,
	onRequest?: (request: BangumiSearchRequest) => void,
	readCache?: (offset: number) => BangumiSearchCachePage | undefined,
) {
	const rows: Awaited<ReturnType<typeof searchSubjects>>['data'] = [];
	const pageCount = normalizeBangumiSearchPages(pages);
	for (let page = 0; page < pageCount; page++) {
		const offset = page * BANGUMI_SEARCH_PAGE_SIZE;
		// 前端已取回这一页时直接复用（只在同关键词同 offset 命中）；缺失页才请求上游
		const cached = readCache?.(offset);
		let result: Awaited<ReturnType<typeof fetchPage>>;
		if (cached) {
			result = cached;
		} else {
			try {
				result = await fetchPage(keyword, offset);
			} catch (error) {
				onRequest?.({
					keyword,
					page: page + 1,
					offset,
					ok: false,
					total: 0,
					error: describeFailure(error),
					data: [],
				});
				throw error;
			}
		}
		const { data, total } = result;
		onRequest?.({
			keyword,
			page: page + 1,
			offset,
			ok: true,
			total,
			data: [...data],
			...(cached ? { cached: true } : {}),
		});
		rows.push(...data);
		// total 已知以它为准；上游不报总数时，不足一页即末页
		if (!data.length || (total > 0 ? rows.length >= total : data.length < BANGUMI_SEARCH_PAGE_SIZE)) {
			// 已到末页：空页、取满 total，或（上游不报总数时）不足一页
			onPage?.(page + 1, rows.length, true);
			break;
		}
		// 最后一页查完也算结束，否则进度会停在「最后一个关键词还差一页」
		onPage?.(page + 1, rows.length, page + 1 >= pageCount);
	}
	return rows;
}

/**
 * 搜索候选条目。
 *
 * **单个关键词失败不拖垮整次匹配**：多关键词时还有别的名字可试，失败原因通过
 * `onFailure` 交给调用方汇总成告警；全部失败时由调用方把第一条原因抛给用户。
 * 失败的关键词按「已查完、0 条」上报进度，否则前端的「N/M 完成」会永远停在中间。
 *
 * @param pages 每个关键词最多翻几页；由同步对话框按次传入，默认 1 页
 * @param fetchPage 只为测试注入；真实路径永远是 `searchSubjects`
 * @param onPage 进度回调：关键词各自并行，所以把关键词名一起带出去
 * @param onFailure 某个关键词检索失败时的回调（含网络错误与上游非 200）
 */
export async function searchCandidates(
	keywords: string[],
	pages: number = DEFAULT_BANGUMI_SEARCH_PAGES,
	fetchPage: typeof searchSubjects = searchSubjects,
	onPage?: (keyword: string, donePages: number, rows: number, done: boolean) => void,
	onFailure?: (keyword: string, error: unknown) => void,
	onRequest?: (request: BangumiSearchRequest) => void,
	readCache?: (keyword: string, offset: number) => BangumiSearchCachePage | undefined,
) {
	const { concurrency } = await getBangumiConfig();
	// 结果按关键词顺序拼接：`normalizeCandidates()` 依赖「先搜到的排在前面」
	const lists = await mapWithConcurrency(keywords, concurrency, async (keyword) => {
		try {
			return await collectSubjectPages(
				keyword,
				pages,
				fetchPage,
				(donePages, rows, done) => onPage?.(keyword, donePages, rows, done),
				onRequest,
				readCache ? (offset) => readCache(keyword, offset) : void 0,
			);
		} catch (error) {
			onFailure?.(keyword, error);
			onPage?.(keyword, 0, 0, true);
			return [];
		}
	});
	return normalizeCandidates(lists.flat());
}

/** 关键词失败原因的可读文案：`ApiError` 自带 message，其它异常兜底成字符串 */
function describeFailure(error: unknown) {
	return error instanceof Error ? error.message : String(error);
}

/**
 * 部分关键词失败时的告警。
 *
 * 不写成「匹配失败」：其余关键词仍取到了候选，模型照常挑选，只是候选池可能缺一块——
 * 用户需要知道的是「结果可能不全，原因是什么」，以及要不要调小范围重试。
 */
function describeSearchFailures(failures: Array<{ keyword: string; message: string }>, total: number) {
	if (!failures.length) {
		return null;
	}
	const names = failures.map((item) => `「${item.keyword}」`).join('、');
	return failures.length === 1
		? `${names}检索失败（${failures[0]!.message}），候选可能不全`
		: `${failures.length}/${total} 个关键词检索失败（${names}），候选可能不全`;
}

/** `runMatch` 的可选参数：集中成一个对象，避免再堆位置参数 */
export interface MatchOptions {
	hint?: string | null;
	/** 每个关键词翻几页，默认 1 */
	pages?: number;
	/** 额外纳入搜索的候选标题（合并成员 / 本地季标题）：逐个勾选，未选则只搜主系列 */
	memberKeywords?: string[];
	/** 用户自己输入的关键词：每个都会独立检索一轮，用于正片与剧场版标题不一致的情况 */
	customKeywords?: string[];
	/** 前端回传的搜索页缓存：命中的关键词页不再请求 Bangumi */
	searchCache?: BangumiSearchCachePage[];
	/** 检索进度回调，由控制器接到进度表与广播上 */
	onProgress?: (event: SearchProgressEvent) => void;
}

/** 季映射：只调一次模型；候选为空时不调用，直接返回告警 */
export async function runMatch(
	seriesName: string,
	seriesTitle: string,
	seasons: LocalSeasonInput[],
	extraTitles: string[] = [],
	options: MatchOptions = {},
): Promise<MatchResult> {
	const hint = normalizeHint(options.hint);
	const pages = normalizeBangumiSearchPages(options.pages);
	const keywords = resolveSearchKeywords(
		seriesTitle,
		seriesName,
		extraTitles,
		options.memberKeywords,
		normalizeCustomKeywords(options.customKeywords),
	);
	const onProgress = options.onProgress;
	onProgress?.({ type: 'begin', pages, keywords });
	const failures: Array<{ keyword: string; message: string }> = [];
	const searchRequests: BangumiSearchRequest[] = [];
	const searchCache = normalizeSearchCache(options.searchCache);
	const candidates = await searchCandidates(
		keywords,
		pages,
		searchSubjects,
		(keyword, donePages, rows, done) => onProgress?.({ type: 'page', keyword, donePages, rows, done }),
		(keyword, error) => failures.push({ keyword, message: describeFailure(error) }),
		(request) => searchRequests.push(request),
		searchCache.size ? (keyword, offset) => searchCache.get(searchPageCacheKey(keyword, offset)) : void 0,
	);
	// 关键词并行检索，回调顺序不稳定：按关键词顺序与页序整理后再返回
	const keywordOrder = new Map(keywords.map((keyword, index) => [keyword, index]));
	searchRequests.sort(
		(left, right) =>
			(keywordOrder.get(left.keyword) ?? keywords.length) -
				(keywordOrder.get(right.keyword) ?? keywords.length) || left.page - right.page,
	);
	if (!candidates.length) {
		// 全失败时把上游原因抛出去：只说「没有结果」会让用户去调页数，方向完全错了
		const reason = failures.map((item) => `${item.keyword}：${item.message}`).join('；');
		throw new ApiError(
			Status.BadGateway,
			failures.length ? `Bangumi 检索失败：${reason}` : `Bangumi 搜索无结果：${seriesTitle}`,
		);
	}
	const searchWarning = describeSearchFailures(failures, keywords.length);
	// 搜索结束、模型还没回来的这段常常是最久的：进度切到「正在挑选」
	onProgress?.({ type: 'model' });
	const summaries = seasons.map((season, index) => summarizeSeason(season, `s${index + 1}`));
	// 多关键词会把候选膨胀成并集：进模型前按 id 去重、并压回单关键词的预算，
	// 界面下拉仍用完整列表（用户可手动选被裁掉的长尾）
	const promptCandidates = limitPromptCandidates(candidates, keywords, pages);
	const { content, usage } = await chatJson(
		buildMatchMessages(seriesTitle, summaries, promptCandidates.candidates, hint),
	);
	const parsed = parseMatchResult(
		extractJsonObject(content),
		summaries,
		candidates.map((item) => item.id),
	);
	const byAlias = new Map(parsed.seasons.map((item) => [item.alias, item]));

	return {
		seriesId: '',
		seriesName,
		seasons: seasons.map((season, index) => {
			const alias = `s${index + 1}`;
			const summary = summaries[index]!;
			const matched = byAlias.get(alias);
			return {
				seasonId: season.seasonId,
				title: season.title,
				path: season.path,
				fileCount: summary.fileCount,
				specialCount: summary.specialCount,
				sampleFiles: summary.sampleFiles,
				order: matched?.order,
				subjectIds: matched?.subjectIds ?? [],
			};
		}),
		candidates,
		keywords,
		pages,
		searchRequests,
		notes: parsed.notes,
		warnings: [
			...(hint ? ['已按补充说明重新匹配'] : []),
			...(searchWarning ? [searchWarning] : []),
			...(promptCandidates.dropped
				? [
						`候选 ${candidates.length} 条，已按标题相关度取 ${promptCandidates.candidates.length} 条送入模型（下拉里仍是全部，可手动选）`,
					]
				: []),
			...parsed.warnings,
			`季映射消耗 ${usage?.total_tokens ?? '?'} tokens`,
		],
	};
}

/** 标签映射：规则命中后，余下标签才调模型 */
export async function resolveTypes(metaTags: string[]) {
	const types = seriesTypes.map((type) => ({ id: type.id, name: type.name }));
	const ruled = matchTagsByRules(metaTags, types);
	if (!ruled.unmatched.length) {
		return { types: ruled.types, matched: [...metaTags], unmatched: [] as string[], warnings: [] as string[] };
	}
	const { content } = await chatJson(buildTagMessages(ruled.unmatched, types));
	const parsed = parseTagResult(extractJsonObject(content), types, ruled.unmatched);
	const hitNames = new Set(
		parsed.types
			.map((id) => types.find((type) => type.id === id)?.name)
			.filter((name): name is string => Boolean(name)),
	);
	return {
		types: types
			.filter((type) => ruled.types.includes(type.id) || parsed.types.includes(type.id))
			.map((type) => type.id),
		matched: [...hitNames],
		unmatched: parsed.ignored,
		warnings: parsed.warnings,
	};
}

/**
 * 生成整套预览。
 *
 * 顺序：先按首播日期排条目，再逐季对齐。任一季规则无法解决时调一次模型，
 * 并且只把该季的文件与官方集传过去，减少输入体积。
 *
 * 带 `hint` 时每一季都强制走模型：用户填补充说明说明他不认可当前结果，
 * 而规则「能确证」只代表集号对得上，不代表归属符合他的判断。代价是季数 × 一次请求。
 */
/**
 * 取出可下载的图片地址。
 *
 * `grid` 故意丢掉：它只是列表缩略图，下载下来放进季图集会是一张糊图。
 */
function pickImageSizes(images: BangumiSubjectSummary['images']) {
	const picked: PreviewSubject['images'] = {};
	for (const size of ['large', 'common', 'medium', 'small'] as const) {
		const url = images?.[size];
		if (url) {
			picked[size] = url;
		}
	}
	return picked;
}

export async function runPreview(
	mapping: SeasonMappingInput[],
	seasons: LocalSeasonInput[],
	rawHint?: string | null,
	subjectCache?: unknown,
): Promise<PreviewResult> {
	const hint = normalizeHint(rawHint);
	const seasonById = new Map(seasons.map((season) => [season.seasonId, season]));
	const warnings: string[] = [];

	const matchedSeasons = mapping.filter((item) => item.subjectIds.length);
	if (!matchedSeasons.length) {
		throw new ApiError(Status.Failed, '没有确认任何季与条目的对应关系');
	}
	for (const item of mapping) {
		if (!seasonById.has(item.seasonId)) {
			throw new ApiError(Status.Failed, `季 ${item.seasonId} 不属于当前系列`);
		}
	}

	const allSubjectIds = [...new Set(matchedSeasons.flatMap((item) => item.subjectIds))];
	const subjectRequests: BangumiSubjectRequest[] = [];
	// 前端已有该条目的详情与全部剧集时直接复用；只有回到第一步新增的条目才真正请求 Bangumi
	const cachedSubjects = normalizeSubjectCache(subjectCache);
	const { details, episodes } = await loadSubjects(
		allSubjectIds,
		(request) => subjectRequests.push(request),
		cachedSubjects,
	);
	const subjectOrder = new Map(allSubjectIds.map((id, index) => [id, index]));
	subjectRequests.sort(
		(left, right) =>
			(subjectOrder.get(left.subjectId) ?? allSubjectIds.length) -
			(subjectOrder.get(right.subjectId) ?? allSubjectIds.length),
	);

	const firstDetail = details.get(orderSubjects(matchedSeasons[0]!.subjectIds, details)[0]!);
	if (!firstDetail) {
		throw new ApiError(Status.BadGateway, '无法读取第一个条目的详情');
	}

	const aiConfig = await getAiConfig();

	/**
	 * 季类型：取该季首个条目的标签，按条目缓存。
	 *
	 * 同一部作品的多季常共享条目，重复解析会白调模型。解析失败只把该季类型留空，
	 * 不让整个预览作废——用户仍可手动勾选类型。
	 */
	const seasonTypeCache = new Map<number, Awaited<ReturnType<typeof resolveTypes>>>();
	async function resolveSeasonTypes(subjectId: number, label: string, targetWarnings: string[]) {
		const cached = seasonTypeCache.get(subjectId);
		if (cached) {
			return cached;
		}
		try {
			const result = await resolveTypes(details.get(subjectId)?.meta_tags ?? []);
			seasonTypeCache.set(subjectId, result);
			return result;
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			targetWarnings.push(`${label}：类型标签解析失败（${message}），类型已留空`);
			const empty = { types: [] as number[], matched: [] as string[], unmatched: [] as string[] };
			seasonTypeCache.set(subjectId, empty as Awaited<ReturnType<typeof resolveTypes>>);
			return empty;
		}
	}
	// 逐季对齐互不依赖，按 AI 设置里的并发数并行。告警先在各自任务内收集，再按季顺序
	// 并回 `warnings`，保证界面上的提示顺序与季列表一致。
	const aligned = await mapWithConcurrency(matchedSeasons, aiConfig.concurrency, async (item) => {
		const season = seasonById.get(item.seasonId)!;
		const seasonWarnings: string[] = [];
		const orderedIds = orderSubjects(item.subjectIds, details);
		const official = collectOfficialEpisodes(buildOfficial(orderedIds, episodes, details));
		let aiAlign: Map<string, OfficialEpisode | null> | undefined;
		let aiMerged: Map<string, OfficialEpisode[]> | undefined;
		let aiTitles: Map<string, string> | undefined;
		let aiKinds: Map<string, EpisodeKind> | undefined;
		let aiNumbers: Map<string, number> | undefined;
		/** 模型对齐失败的原因；有补充说明时要让用户看到「说明没生效」，不能静默退回规则 */
		let alignFailure = '';

		// 始终交给模型分析「文件 → 官方剧集」：规则能确证的只是文件集号碰巧等于官方 sort，
		// 不代表归属正确——OVA / 特别篇 / 发布组编号 / 少集补位都会让同号指向另一集。
		// 规则只在模型调用失败或没返回有效 map 时兜底，保证预览仍能生成。
		if (season.episodes.length) {
			const files = orderLocalFiles(season.episodes.map((episode) => episode.fileName));
			try {
				const { content } = await chatJson(
					buildAlignMessages(season.path, files, official, parseEpisodeNumber, hint),
				);
				const parsed = parseAlignResult(extractJsonObject(content), files, official);
				seasonWarnings.push(...parsed.warnings.map((warning) => `${season.path}：${warning}`));
				if (parsed.reason) {
					seasonWarnings.push(`${season.path}：AI 备注 ${parsed.reason}`);
				}
				if (parsed.map.size) {
					aiAlign = parsed.map;
					aiMerged = parsed.merged;
					aiTitles = parsed.titles;
					aiKinds = parsed.kinds;
					aiNumbers = parsed.numbers;
				} else {
					seasonWarnings.push(`${season.path}：AI 未返回有效对齐结果，已退回规则对齐`);
				}
			} catch (error) {
				// 模型不可用不该让整季作废：保留规则已确证的部分，其余留空等人工确认
				const message = error instanceof Error ? error.message : String(error);
				alignFailure = message;
				seasonWarnings.push(`${season.path}：AI 对齐失败（${message}），仅保留能确证的文件，其余请手动确认`);
			}
		}

		const preview = buildSeasonPreview(season, official, aiAlign, aiMerged, aiTitles, aiKinds, aiNumbers);
		// 写在季级 warnings 上：只有这里会被预览界面渲染，顶层 warnings 前端不消费
		if (seasonWarnings.length) {
			preview.warnings.unshift(...seasonWarnings);
		}
		if (hint) {
			preview.warnings.push(
				alignFailure
					? `按补充说明重新对齐失败（${alignFailure}），已保留规则能确证的部分`
					: '已按补充说明重新对齐',
			);
		}
		preview.title = normalizeSeasonTitle(
			orderedIds.map((id) => details.get(id)?.name_cn || details.get(id)?.name || ''),
		);
		// 季资料取该季自己的条目，不能复用系列首条目：split cour 的第二季资料完全不同
		const seasonDetail = details.get(orderedIds[0]!)!;
		const seasonTypes = await resolveSeasonTypes(orderedIds[0]!, season.path, seasonWarnings);
		const withProfile: PreviewSeason = {
			...preview,
			seriesId: season.seriesId,
			seriesTitle: season.seriesTitle,
			seriesPath: season.seriesPath,
			seriesMainSeasonId: season.seriesMainSeasonId,
			subjectIds: orderedIds,
			profile: {
				title: preview.title,
				description: stripSummary(seasonDetail.summary),
				date: parseDate(seasonDetail.date),
				status: deriveStatus(orderedIds.flatMap((id) => episodes.get(id) ?? [])).status,
				types: seasonTypes.types,
				typesMatched: seasonTypes.matched,
				typesUnmatched: seasonTypes.unmatched,
			},
		};
		return { preview: withProfile, warnings: [...preview.warnings, ...preview.notes] };
	});

	const previewSeasons: PreviewSeason[] = aligned.map((item) => item.preview);
	for (const item of aligned) {
		warnings.push(...item.warnings);
	}

	return {
		seriesId: '',
		// 图片选择器按这个顺序列条目：与季列表一致，用户看到的第一个条目就是主条目
		subjects: allSubjectIds.map((id) => {
			const detail = details.get(id);
			return {
				subjectId: id,
				name: detail?.name ?? '',
				nameCn: detail?.name_cn ?? '',
				images: pickImageSizes(detail?.images),
				platform: detail?.platform ?? '',
				date: detail?.date ?? '',
				eps: detail?.eps ?? 0,
				totalEpisodes: detail?.total_episodes ?? 0,
				tags: (detail?.tags ?? []).map((tag) => ({ name: tag.name, count: tag.count })),
				metaTags: [...(detail?.meta_tags ?? [])],
				summary: stripSummary(detail?.summary),
				episodes: (episodes.get(id) ?? []).map((episode) => ({
					id: episode.id,
					type: episode.type,
					sort: episode.sort,
					name: episode.name ?? '',
					nameCn: episode.name_cn ?? '',
					airdate: episode.airdate ?? '',
				})),
			};
		}),
		subjectRequests,
		seasons: previewSeasons,
		warnings,
	};
}

/**
 * 季标题规范化。
 *
 * 一部作品的多条条目名通常只差「第2部分」「第二季」这类后缀，直接拼起来会得到一长串
 * 重复的作品名。这里取第一条的名字作为基底，后续条目只保留差异部分追加在后面。
 *
 * 多条目之间必须用分隔符（` / `）而不是空格：空格连写时「某动画 OVA」会被读成
 * 一个标题，让人以为这一季就是 OVA。分隔符表明它们是并列的多个来源，
 * 这一季同时包含这些条目的内容。
 */
export function normalizeSeasonTitle(names: string[]) {
	const cleaned = names.map((name) => name.trim()).filter(Boolean);
	if (!cleaned.length) {
		return '';
	}
	if (cleaned.length === 1) {
		return cleaned[0]!;
	}
	const base = cleaned[0]!;
	const extras = cleaned
		.slice(1)
		.map((name) => {
			// 去掉与基底的公共前缀，只留下「第2部分」这类区分信息
			let index = 0;
			while (index < base.length && index < name.length && base[index] === name[index]) {
				index++;
			}
			return name
				.slice(index)
				.replace(/^[\s·・:：—-]+/, '')
				.trim();
		})
		.filter(Boolean);
	return extras.length ? [base, ...extras].join(' / ') : base;
}

/**
 * 校验排序数组是否是「该季全部集的一个排列」。
 *
 * 长度不符、存在重复、或出现不属于该季的 id 都必须拒绝：`rewriteEpisodeOrder`
 * 会对未列出的集做末尾追加，如果这里放过缺项，用户看到的结果会与预览不一致。
 */
export function validateOrder(order: string[], allowedIds: string[]): { ok: true } | { ok: false; message: string } {
	if (order.length !== allowedIds.length) {
		return { ok: false, message: `排序数组必须包含该季全部 ${allowedIds.length} 个集` };
	}
	const allowed = new Set(allowedIds);
	const seen = new Set<string>();
	for (const id of order) {
		if (seen.has(id)) {
			return { ok: false, message: `排序数组存在重复集 ${id}` };
		}
		if (!allowed.has(id)) {
			return { ok: false, message: `集 ${id} 不属于该季` };
		}
		seen.add(id);
	}
	return { ok: true };
}

/**
 * 应用 changeSet。
 *
 * 入参是「主系列 + 被合并的成员系列」：季可能来自其中任何一个，
 * 因此按 `seasonId` 跨系列查找，写回各自的季；系列字段（标题、简介等）只写主系列。
 *
 * 校验在写之前完成：季与集必须属于这个合并组，`order` 必须是该季全部集的一个排列。
 * 任一校验失败整次中止，不产生半套数据。
 */
export async function applyChangeSet(group: Series[], input: ApplyInput): Promise<ApplyResult> {
	const main = group[0]!;
	const seasonById = new Map<string, Season>();
	for (const series of group) {
		for (const season of await series.seasons) {
			seasonById.set(await season.id, season);
		}
	}

	const result: ApplyResult = { series: [], seasons: [] };

	// 主季由用户在确认页选定：先只校验归属（必须在这个合并组里），
	// 写入放到季资料之后——指针指向的那一季可能正是本次才写好资料的。
	if (input.series?.mainSeasonId && !seasonById.has(input.series.mainSeasonId)) {
		throw new ApiError(Status.Failed, '主季必须是本系列或合并组内的季');
	}

	// 成员系列自己的字段：标题、主节点图集、主季。归属必须落在**那个系列**自己身上。
	// 不校验系列归属会让「成员 A 选了属于 B 的季」或「B 的图集写进 A 的库文件」，
	// 读取层投影时才发现季不在这个系列，页头直接空掉。
	const memberSeries = input.memberSeries ?? [];
	const mainSeriesId = main.getSeriesId();
	const seriesById = new Map<string, Series>(group.map((series) => [series.getSeriesId(), series]));
	for (const item of memberSeries) {
		if (item.seriesId === mainSeriesId) {
			throw new ApiError(Status.Failed, '主系列的字段走 series，不要在 memberSeries 里重复提交');
		}
		const owner = seriesById.get(item.seriesId);
		if (!owner) {
			throw new ApiError(Status.Failed, `系列 ${item.seriesId} 不属于该合并组`);
		}
		if (item.mainSeasonId) {
			const season = seasonById.get(item.mainSeasonId);
			if (!season || season.getSeries().getSeriesId() !== item.seriesId) {
				throw new ApiError(Status.Failed, `系列 ${item.seriesId} 的主季必须是它自己的季`);
			}
		}
		if (item.images) {
			// 成员图集只认它自己的 `.img`：引用虽然同名，文件在哪个系列目录里是确定的
			const unique = [...new Set(item.images)];
			const valid = await owner.filterImageRefs(unique);
			if (valid.length !== unique.length) {
				throw new ApiError(Status.Failed, `系列 ${item.seriesId} 的图集存在该系列 .img 里不存在的引用`);
			}
		}
	}

	// 先做结构性校验，避免写到一半才发现 id 不属于这个合并组
	for (const item of input.seasons ?? []) {
		const season = seasonById.get(item.seasonId);
		if (!season) {
			throw new ApiError(Status.Failed, `季 ${item.seasonId} 不属于该系列`);
		}
		if (item.order) {
			const episodes = await season.episodes;
			const ids = await Promise.all(episodes.map((episode) => episode.id));
			const check = validateOrder(item.order, ids);
			if (!check.ok) {
				throw new ApiError(Status.Failed, `${item.seasonId}：${check.message}`);
			}
		}
		if (item.episodes) {
			const episodes = await season.episodes;
			const allowed = new Set(await Promise.all(episodes.map((episode) => episode.id)));
			for (const entry of item.episodes) {
				if (!allowed.has(entry.episodeId)) {
					throw new ApiError(Status.Failed, `集 ${entry.episodeId} 不属于季 ${item.seasonId}`);
				}
			}
		}
		if (item.images) {
			// 只做「是否都在本系列 .img 内」的校验，真正写入在下面按组顺序进行。
			// 季可能来自成员系列，引用相对各自系列目录，因此必须问这一季自己的系列。
			const owner = season.getSeries();
			const unique = [...new Set(item.images)];
			const valid = await owner.filterImageRefs(unique);
			if (valid.length !== unique.length) {
				throw new ApiError(Status.Failed, `季 ${item.seasonId} 有图片引用不存在或不在该系列的 .img 内`);
			}
		}
		if (!isUndefined(item.status) && item.status !== 0 && !isWritableSeriesStatus(item.status)) {
			throw new ApiError(Status.Failed, `季 ${item.seasonId} 的状态无效`);
		}
		if (item.types) {
			const allowed = new Set(seriesTypes.map((type) => type.id));
			if (item.types.some((id) => !allowed.has(id))) {
				throw new ApiError(Status.Failed, `季 ${item.seasonId} 存在无效的类型`);
			}
		}
		// 主季一旦绑定就不可摘除：解绑会让系列投影立刻回落到一份从未维护过的默认值。
		// 撤销的唯一路径是删除该季目录，届时指针悬空、读取层自然回落。
		if (item.subjectIds && !item.subjectIds.length) {
			const owner = season.getSeries();
			if ((await owner.mainSeasonId) === (await season.id)) {
				throw new ApiError(Status.Failed, '主季不能解绑 Bangumi 条目；要撤销请删除该季目录');
			}
		}
		// 归属校验必须在写入前完成：`updateEntry()` 自己也会校验，但那时资料字段已经落盘，
		// 抛错就留下了「资料改了、归属没改」的半套状态。
		if (item.asEntry === false && item.hostSeasonId) {
			const target = seasonById.get(item.hostSeasonId);
			if (!target) {
				throw new ApiError(Status.Failed, `季 ${item.seasonId} 的并入目标不属于该系列`);
			}
			if (target === season) {
				throw new ApiError(Status.Failed, `季 ${item.seasonId} 不能并入自己`);
			}
			if (target.getSeries() !== season.getSeries()) {
				throw new ApiError(Status.Failed, `季 ${item.seasonId} 不能并入其他系列的季`);
			}
			if (!(await target.asEntry)) {
				throw new ApiError(Status.Failed, '不能并入一个未独立展示的季');
			}
		}
	}

	if (input.series?.images) {
		const unique = [...new Set(input.series.images)];
		const valid = await main.filterImageRefs(unique);
		if (valid.length !== unique.length) {
			throw new ApiError(Status.Failed, '系列图集存在不存在的图片引用');
		}
	}

	// 系列标题由用户在确认页自己确认：只在提交了非空值时才写系列自身。
	// 不从条目标题推断——那是季的名字（「XX 第二季」），而系列名是编辑决定的事，
	// 推断错了会把首页卡片、导航标题一起改掉。
	if (input.series?.title) {
		await main.updateTitle(input.series.title);
		result.series.push('title');
	}

	// 系列主节点除标题外只剩图集：展示字段里的简介/日期/状态/类型是主季的投影，
	// 同步只写季，不再产出一份独立的系列资料。
	if (input.series?.images) {
		await main.replaceImages(input.series.images);
		result.series.push('images');
	}

	// 成员系列自己的标题与封面：合并时它们只影响成员自己的页头，
	// 取消合并后也是它唯一的一份系列资料，所以同样要写进成员自己的库文件。
	for (const item of memberSeries) {
		const owner = seriesById.get(item.seriesId)!;
		if (item.title) {
			await owner.updateTitle(item.title);
			result.series.push('memberTitle');
		}
		if (item.images) {
			await owner.replaceImages(item.images);
			result.series.push('memberImages');
		}
	}

	for (const item of input.seasons ?? []) {
		const season = seasonById.get(item.seasonId)!;
		const profile: string[] = [];
		if (item.title) {
			await season.updateTitle(item.title);
			profile.push('title');
		}
		// 其余资料字段统一走 `updateProfile()`：它负责 trim、类型去重与 subjectIds 归一化，
		// 逐字段 `write()` 会把同一套规则再抄一遍。
		const patch: SeasonProfilePatch = {};
		if (!isUndefined(item.description)) {
			patch.description = item.description;
		}
		if (!isUndefined(item.date)) {
			patch.date = item.date;
		}
		if (item.types) {
			patch.types = item.types;
		}
		if (!isUndefined(item.status)) {
			patch.status = item.status;
		}
		if (item.subjectIds) {
			patch.subjectIds = item.subjectIds;
		}
		const patchFields = Object.keys(patch);
		if (patchFields.length) {
			await season.updateProfile(patch);
			profile.push(...patchFields);
		}
		// 系列还没有主季时，第一个绑上条目的季自动成为主季：同步完系列字段立刻跟着变，
		// 否则用户会以为「同步成功了但详情页还是老样子」。
		if (item.subjectIds?.length) {
			const owner = season.getSeries();
			if (!(await owner.mainSeasonId)) {
				await owner.setMainSeason(item.seasonId);
			}
		}
		// 归属最后写：`asEntry=true` 会清空挂靠，前面的资料写入不受影响
		if (!isUndefined(item.asEntry)) {
			await season.updateEntry(item.asEntry, item.hostSeasonId ?? '');
		}
		if (item.images) {
			await season.updateImages(item.images);
		}
		if (item.episodes?.length) {
			const episodeById = new Map<string, Episode>();
			// 值为 `null` 表示清空该集集号；对不上的额外视频要能把旧数字清掉
			const numberUpdates = new Map<string, number | null>();
			// 合并集的结束集号：与起始集号一起写，缺省即「单集」，会清掉该集旧的区间
			const endUpdates = new Map<string, number>();
			for (const episode of await season.episodes) {
				episodeById.set(await episode.id, episode);
			}
			for (const entry of item.episodes) {
				const episode = episodeById.get(entry.episodeId)!;
				await episode.updateTitle(entry.title);
				// 集类型与标题一起写：官方把某一集标成特别篇时，只改标题会丢掉这个信息
				if (entry.kind) {
					await episode.updateKind(entry.kind);
				}
				if (!isUndefined(entry.episodeNumber)) {
					numberUpdates.set(entry.episodeId, entry.episodeNumber);
				}
				if (
					!isUndefined(entry.episodeNumber) &&
					entry.episodeNumber !== null &&
					!isUndefined(entry.episodeNumberEnd) &&
					entry.episodeNumberEnd > entry.episodeNumber
				) {
					endUpdates.set(entry.episodeId, entry.episodeNumberEnd);
				}
			}
			if (numberUpdates.size) {
				await season.updateEpisodeNumbers(numberUpdates, endUpdates);
			}
		}
		if (item.order?.length) {
			await season.rewriteEpisodeOrder(item.order);
		}
		result.seasons.push({
			seasonId: item.seasonId,
			title: profile.includes('title'),
			order: item.order?.length ?? 0,
			episodes: item.episodes?.length ?? 0,
			profile,
			images: item.images?.length ?? 0,
			entry: !isUndefined(item.asEntry),
		});
	}

	// 主季在季资料写完之后再设：投影是读时派生，此时指针已指向最终值，
	// 页头不会出现「资料换了、主季还是旧的那一季」的中间态。
	if (input.series?.mainSeasonId && (await main.mainSeasonId) !== input.series.mainSeasonId) {
		await main.setMainSeason(input.series.mainSeasonId);
		result.series.push('mainSeasonId');
	}

	// 成员系列的主季同理：各自写各自的库文件，成员单独打开时页头才有内容
	for (const item of memberSeries) {
		if (!item.mainSeasonId) {
			continue;
		}
		const owner = seriesById.get(item.seriesId)!;
		if ((await owner.mainSeasonId) === item.mainSeasonId) {
			continue;
		}
		await owner.setMainSeason(item.mainSeasonId);
		result.series.push('memberMainSeasonId');
	}

	// 季可能来自成员系列，保存要等整组落盘
	await Promise.all(group.map((item) => item.waitDataSave()));
	return result;
}
