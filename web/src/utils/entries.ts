/**
 * 首页条目：把「系列列表」展开成可展示的卡片集合。
 *
 * 按系列与按季两种展示方式共用同一份实现（设计 `02` 5.1）。这里只做纯数据变换：
 * 字段回落、封面回落、成员归属都发生在这一层，组件与 store 不再各自推导，
 * 否则「列表有日期、详情空白」这类分叉迟早出现。
 */

import type { RouteLocationRaw } from 'vue-router';
import type { SeasonIndexItem, SeriesIndexItem } from '~types/videos';
import { isSeasonEntry } from '~shared/season-entry';
import { WebRoute } from '~shared/web-route-config';
import { applySeriesQuery, type SeriesDateRange, type SeriesQueryItem, type SeriesSortMode } from './seriesQuery';

/** 首页展示方式：按系列（现状）或按季（每季独立成卡） */
export type IndexDisplayMode = 'series' | 'season';

/** 展示方式白名单：本地存了脏值时回落到按系列 */
export const INDEX_DISPLAY_MODES: readonly IndexDisplayMode[] = ['series', 'season'];

/** 归一化展示方式，脏值一律按 `series` 处理（与筛选/排序的白名单写法一致） */
export function normalizeDisplayMode(value: unknown): IndexDisplayMode {
	return INDEX_DISPLAY_MODES.includes(value as IndexDisplayMode) ? (value as IndexDisplayMode) : 'series';
}

/**
 * 一个可展示的条目。
 *
 * `time` 字段集合（title/description/date/types/status）已经过回落，筛选、排序、
 * 时间轴分组与关键词匹配都直接读它们，不再区分「系列字段」与「季字段」。
 *
 * 泛型参数保留原始系列类型：首页传的是数据层的 `Series` 领域对象（卡片要用它的方法），
 * 纯逻辑测试传的是普通对象。不写成 `SeriesIndexItem` 会在渲染时丢掉领域方法。
 */
export interface IndexEntry<T extends SeriesIndexItem = SeriesIndexItem> extends SeriesQueryItem {
	/** 与 `key` 相同：查询层的 `SeriesQueryItem` 约定用 `id`，这里保留两者以免调用方各自取名 */
	id: string;
	kind: 'series' | 'season';
	/** 卡片主键：系列条目用系列 id，季条目用季 id */
	key: string;
	/** 条目所属系列 id（成员季是成员系列 id） */
	seriesId: string;
	/** 合并组主系列 id：收藏与「上次看到」都按它落库 */
	mainSeriesId: string;
	/** 首图绝对路径，为空表示没有可用封面 */
	cover: string;
	/** 季条目的季标题与季节 id；系列条目为空 */
	seasonId?: string;
	/** 季条目所属系列标题（成员季显示主系列标题，用于角标） */
	hostTitle?: string;
	/** 原始系列摘要：卡片跳转、合并叠层仍需要它 */
	series: T;
	/** 季摘要：只有季条目有 */
	season?: SeasonIndexItem;
}

/**
 * 成员系列 → 主系列。
 *
 * 由各主系列的 `mergedIds` 反推，不依赖服务端新增字段；悬空 id 自然被忽略
 * （那些成员不在列表里）。
 */
function buildMemberToMain(list: SeriesIndexItem[]): Map<string, string> {
	const result = new Map<string, string>();
	for (const series of list) {
		for (const memberId of series.mergedIds ?? []) {
			if (memberId !== series.id) {
				result.set(memberId, series.id);
			}
		}
	}
	return result;
}

/** 系列首图；空时回落第一个有图的季（季条目同规则） */
function coverOfSeries(series: SeriesIndexItem): string {
	if (series.images?.[0]) {
		return series.images[0];
	}
	return series.seasonEntries.find((season) => season.cover)?.cover ?? '';
}

/**
 * 季条目字段回落。
 *
 * 空串、空数组、`0`、空日期都回落到系列主节点：没有单独资料的季仍然能从属于主节点，
 * 不会因为字段为空被筛选排除或落到「未设置上线时间」。回落只影响展示，不写回季数据。
 */
function entryOfSeason<T extends SeriesIndexItem>(
	season: SeasonIndexItem,
	series: T,
	mainSeriesId: string,
	mainTitle: string,
): IndexEntry<T> {
	return {
		kind: 'season',
		id: season.id,
		key: season.id,
		seriesId: series.id,
		mainSeriesId,
		seasonId: season.id,
		title: season.title || series.title,
		description: season.description || series.description,
		date: season.date?.[0] && season.date?.[1] ? season.date : series.date,
		types: season.types?.length ? season.types : series.types,
		status: season.status || series.status,
		cover: season.cover || coverOfSeries(series),
		hostTitle: mainTitle,
		series,
		season,
	};
}

/** 系列条目：字段直接取主节点，封面按「系列首图 → 第一个有图的季」回落 */
function entryOfSeries<T extends SeriesIndexItem>(series: T): IndexEntry<T> {
	return {
		kind: 'series',
		id: series.id,
		key: series.id,
		seriesId: series.id,
		mainSeriesId: series.id,
		title: series.title,
		description: series.description,
		date: series.date,
		types: series.types,
		status: series.status,
		cover: coverOfSeries(series),
		series,
	};
}

/**
 * 生成首页条目集合（唯一实现）。
 *
 * - `series`：每个主系列一条，无条件生成；成员系列不出。
 * - `season`：主系列在「没有季」或「存在非独立季」时保留系列条目；全部季独立时不出，
 *   避免同一部作品两张卡。成员系列永远不出系列条目，但它的独立季照常成卡。
 *   挂靠季（`hostSeasonId` 指向独立季）不单独成卡，随被挂靠的季展示。
 */
export function buildEntries<T extends SeriesIndexItem>(list: T[], mode: IndexDisplayMode): IndexEntry<T>[] {
	const memberToMain = buildMemberToMain(list);
	const byId = new Map(list.map((series) => [series.id, series]));
	if (mode === 'series') {
		return list.filter((series) => !memberToMain.has(series.id)).map(entryOfSeries);
	}

	const entries: IndexEntry<T>[] = [];
	for (const series of list) {
		const mainId = memberToMain.get(series.id) ?? series.id;
		const main = byId.get(mainId) ?? series;
		const seasons = series.seasonEntries ?? [];
		const independent = seasons.filter(isSeasonEntry);
		const independentIds = new Set(independent.map((season) => season.id));
		// 挂靠到有效独立季的季随那张季卡展示，不参与「是否需要系列条目」的判断；
		// 指向非独立季或悬空 id 的按「并入系列」处理，才是系列条目要承接的那部分。
		const orphanDependent = seasons.filter(
			(season) => !isSeasonEntry(season) && !(season.hostSeasonId && independentIds.has(season.hostSeasonId)),
		);

		// 成员季的角标统一显示主系列标题，不显示成员自己的标题
		for (const season of independent) {
			entries.push(entryOfSeason(season, series, mainId, main.title));
		}
		if (series.id !== mainId) {
			continue;
		}
		// 有「并入系列」的季要随系列展示；一个季都没有时也得留一张卡，否则整部作品消失
		if (seasons.length === 0 || orphanDependent.length > 0) {
			entries.push(entryOfSeries(series));
		}
	}
	return entries;
}

/**
 * 条目卡片的跳转目标（唯一实现）。
 *
 * 季条目进季详情页（`/season/:seasonId`），系列条目进系列详情页。
 * 系列条目的 `series` 在按系列模式下必然是主系列（成员已被 `buildEntries` 排除），
 * 不需要再按 `mainSeriesId` 反查一次。
 */
export function entryTarget(entry: IndexEntry): RouteLocationRaw {
	if (entry.kind === 'season' && entry.seasonId) {
		// 季详情页与系列详情页一样把标题带在地址末尾：地址栏里能认出是哪一季
		return {
			name: WebRoute.SEASON,
			// 末段为空会让 `/season/:seasonId/:name` 匹配失败，兜一个占位名
			params: { seasonId: entry.seasonId, name: entry.season?.title || entry.title || '季' },
		};
	}
	return { name: WebRoute.DETAIL, params: { seriesId: entry.series.id, name: entry.series.name } };
}

/**
 * 首页分页数据。
 *
 * 「先展开条目，再复用同一套筛选 / 排序 / 截断」：搜索页仍走系列维度
 * （设计 5.1 明确只有首页跟随展示方式），因此不复用这个入口。
 */
export function buildEntryPage<T extends SeriesIndexItem>(
	all: T[],
	mode: IndexDisplayMode,
	keyword: string,
	query:
		| { sortMode?: SeriesSortMode; types?: number[]; statuses?: number[]; dateRange?: SeriesDateRange | null }
		| null
		| undefined,
	page: number,
	pageSize: number,
) {
	const list = applySeriesQuery(buildEntries(all, mode), keyword, query);
	const safePage = Number.isFinite(page) && page > 0 ? Math.floor(page) : 1;
	const safeSize = Number.isFinite(pageSize) && pageSize > 0 ? Math.floor(pageSize) : list.length;
	return { items: list.slice(0, safePage * safeSize), total: list.length };
}
