/**
 * 独立检索与条目详情（创建系列 / 新建季的抽屉数据）。
 *
 * 与 `sync.ts` 的区别是**没有作用域**：同步的三段接口都以「某个已存在的系列」为中心，
 * 而新建时还没有系列、新建季时目录还没被扫描到，套不进那一套。这里只提供两件事：
 * 按关键词或季度列出候选、按 id 批量取条目详情；都是只读的，不写库、不建目录、不扫描。
 */
import { Status } from '~shared/http-status';
import {
	BANGUMI_SEARCH_PAGE_SIZE,
	normalizeBangumiSearchOffset,
	normalizeBangumiSearchPages,
} from '~shared/bangumi-search';
import { ApiError } from '~server/src/error';
import { mapWithConcurrency } from '~server/src/utils/concurrency';
import { getSubject, searchSubjectPage } from './client';
import type { BangumiSearchQuery, BangumiSearchSort } from './client';
import { getBangumiConfig } from './config';
import type { BangumiSubjectImages, BangumiSubjectSummary } from './types';

/** 候选上限：页数上限（5）× 单页 10 条 */
const MAX_CANDIDATES = BANGUMI_SEARCH_PAGE_SIZE * 5;
/** 一次批量取详情的条目数上限：抽屉最多同时选中三个条目，20 已经是宽松值 */
export const MAX_SUBJECT_DETAILS = 20;

/**
 * 创建抽屉用的候选条目。
 *
 * 只保留界面上要显示、以及在确认页会写进库的字段。`tags` 截断到前 8 个：
 * 这是给人看的提示，不是类型推断的输入（那条路走 `meta_tags`）。
 */
export interface BangumiCandidateView {
	id: number;
	name: string;
	nameCn: string;
	/** 首播日期 `YYYY-MM-DD`，未定档时为空 */
	date?: string;
	platform?: string;
	/** 本篇话数 */
	eps?: number;
	summary?: string;
	/** 列表缩略图（`grid`），没有封面时为空串 */
	cover: string;
	tags: string[];
	/** 评分（0–10），没有评分时为 `null` */
	rating: number | null;
	/** 收藏人数，用来在同名作品里大致判断热度 */
	collection: number | null;
	/** 放送星期：1=周一 … 7=周日，未定档时缺失（抽屉按它分组） */
	airWeekday?: number;
}

export interface BangumiSearchInput {
	keyword?: string;
	airDate?: { from: string; to: string };
	sort?: BangumiSearchSort;
	searchPages?: number;
	/** 起点条数（不是页号）：「加载更多」从上次返回的 `nextOffset` 接着翻 */
	offset?: number;
}

/**
 * 首播日期 → 放送星期（1=周一 … 7=周日）。
 *
 * Bangumi 的搜索与详情都不保证返回放送星期字段，而首播日期就是第一集的播出日，
 * 对当季新番来说两者一致。未定档（空日期或格式不对）时返回 undefined，
 * 由抽屉归入「未定档」组——不要猜成周一。
 */
export function weekdayOfDate(value?: string) {
	if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
		return undefined;
	}
	const date = new Date(value + 'T00:00:00Z');
	if (Number.isNaN(date.getTime())) {
		return undefined;
	}
	const day = date.getUTCDay();
	return day === 0 ? 7 : day;
}

export function toCandidateView(subject: BangumiSubjectSummary): BangumiCandidateView {
	return {
		id: subject.id,
		name: subject.name ?? '',
		nameCn: subject.name_cn ?? '',
		...(subject.date ? { date: subject.date } : {}),
		...(subject.platform ? { platform: subject.platform } : {}),
		...(subject.eps ? { eps: subject.eps } : {}),
		...(subject.summary ? { summary: subject.summary } : {}),
		cover: subject.images?.grid ?? '',
		tags: (subject.tags ?? []).slice(0, 8).map((tag) => tag.name),
		rating: subject.rating?.score ?? null,
		collection: subject.collection?.collect ?? null,
		...(weekdayOfDate(subject.date) ? { airWeekday: weekdayOfDate(subject.date) } : {}),
	};
}

/** 一次检索的返回：候选 + 还能不能接着翻 */
export interface BangumiSearchResult {
	candidates: BangumiCandidateView[];
	/** `false` 表示已经到末页，前端不再显示「加载更多」 */
	hasMore: boolean;
	/** 下次请求的 `offset`：用「本页实际读到多少条」算，不是页号 × 页大小 */
	nextOffset: number;
}

/**
 * 按页列出候选。
 *
 * 单页固定 10 条，页数由调用方给（1–5），起点由 `offset` 给。串行翻页：下一跳依赖上一跳，
 * 并行没有意义；末页判定优先用上游 `total`，拿不到时按「不足一页」处理——与同步流程
 * 同一套规则，否则某一页给得偏少就会静默少取候选。
 *
 * 跨页按 id 去重并保序：同一个条目可能同时命中中文名与日文名的检索结果。
 *
 * `nextOffset` 必须由「起点 + 本页实际条数」推进，不能用「页数 × 页大小」：去重会让
 * 条数与页号脱钩，照页大小推进会跳过条目（翻页时表现为莫名少几部）。
 */
export async function searchCandidates(input: BangumiSearchInput): Promise<BangumiSearchResult> {
	const keyword = input.keyword?.trim();
	if (!keyword && !input.airDate) {
		throw new ApiError(Status.Failed, '请填写关键词或选择季度', '请填写关键词或选择季度');
	}
	const query: BangumiSearchQuery = {
		...(keyword ? { keyword } : {}),
		...(input.airDate ? { airDate: input.airDate } : {}),
		...(input.sort ? { sort: input.sort } : {}),
	};
	const pages = normalizeBangumiSearchPages(input.searchPages);
	const startOffset = normalizeBangumiSearchOffset(input.offset);
	const seen = new Map<number, BangumiSubjectSummary>();
	let hasMore = false;
	let nextOffset = startOffset;

	for (let page = 0; page < pages; page++) {
		const pageOffset = startOffset + page * BANGUMI_SEARCH_PAGE_SIZE;
		const result = await searchSubjectPage(query, pageOffset);
		for (const subject of result.data) {
			if (!seen.has(subject.id)) {
				seen.set(subject.id, subject);
			}
		}
		nextOffset = pageOffset + result.data.length;
		// 上游给了总数就按总数停（**只信 total**），拿不到时「不足一页」即为末页：
		// 与同步流程同一套规则。不要在这里追加「不足一页就停」——上游偶尔给不满页，
		// 那样会在 total 明明还有余量时提前收尾，表现为候选莫名少几部
		const reachEnd = result.total
			? pageOffset + BANGUMI_SEARCH_PAGE_SIZE >= result.total
			: result.data.length < BANGUMI_SEARCH_PAGE_SIZE;
		if (!result.data.length || reachEnd) {
			hasMore = false;
			break;
		}
		// 只在「这一页是满页且没到总数」时才认为后面还有
		hasMore = true;
	}

	const candidates = [...seen.values()].slice(0, MAX_CANDIDATES).map(toCandidateView);
	return { candidates, hasMore, nextOffset };
}

/** 条目详情：确认页要展示的简介、封面与标签都在这里 */
export interface BangumiSubjectDetail {
	id: number;
	name: string;
	nameCn: string;
	date?: string;
	platform?: string;
	eps?: number;
	summary?: string;
	images: Partial<BangumiSubjectImages>;
	tags: string[];
	/** 放送星期：1=周一 … 7=周日，未定档时缺失 */
	airWeekday?: number;
}

/**
 * 批量取条目详情。
 *
 * 条目之间并行（上限取设置里的 `bangumi.concurrency`），单个条目内部不并发。
 * 不存在的条目直接跳过而不是整批失败：用户在抽屉里选的可能是已被删除的条目，
 * 少一条也要能继续创建，由调用方按「返回数 < 请求数」提示。
 */
export async function readSubjectDetails(subjectIds: number[]): Promise<BangumiSubjectDetail[]> {
	const unique = [...new Set(subjectIds)];
	if (!unique.length) {
		return [];
	}
	if (unique.length > MAX_SUBJECT_DETAILS) {
		throw new ApiError(Status.Failed, `一次最多查询 ${MAX_SUBJECT_DETAILS} 个条目`);
	}
	const { concurrency } = await getBangumiConfig();
	const details = await mapWithConcurrency(unique, concurrency, async (id) => await getSubject(id));
	const result: BangumiSubjectDetail[] = [];
	for (const detail of details) {
		if (!detail) {
			continue;
		}
		result.push({
			id: detail.id,
			name: detail.name ?? '',
			nameCn: detail.name_cn ?? '',
			...(detail.date ? { date: detail.date } : {}),
			...(detail.platform ? { platform: detail.platform } : {}),
			...(detail.eps ? { eps: detail.eps } : {}),
			...(detail.summary ? { summary: detail.summary } : {}),
			images: detail.images ?? {},
			tags: (detail.tags ?? []).slice(0, 20).map((tag) => tag.name),
			...(weekdayOfDate(detail.date) ? { airWeekday: weekdayOfDate(detail.date) } : {}),
		});
	}
	return result;
}
