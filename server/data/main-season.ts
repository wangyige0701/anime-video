/**
 * 主季投影：系列展示字段的来源解析。
 *
 * 系列自身的标题/简介/日期/类型/状态只是「默认值」，真正的来源是它指向的主季
 * （`Series.mainSeasonId`）。这里把「怎么取、取不到怎么回落」收敛成一组纯函数，
 * 数据层的 `readers` 只负责把它们接到 DTO 上，避免规则散落到 controller 与前端。
 *
 * 三条不变式：
 * 1. **只读派生**：投影永不写回系列配置，主季被删/指针悬空时系列自动回到自身默认值，
 *    所以「恢复原数据」不需要备份、不需要迁移。
 * 2. **逐字段判定**：主季的某个字段「没设置」时保留系列默认值，不用空值把系列覆盖成空。
 * 3. **不做智能补位**：指针指不到就回落自身，不自动改指到别的季。
 */
import type { SeriesStoreStruct } from '~types/videos';

/** 年月元组，与 `Series.date` 同构 */
export type ProfileDate = [year?: number, month?: number];

/** 主季参与投影的最小字段集 */
export interface MainSeasonProfile {
	id: string;
	/** 季目录名，用于判断标题是不是「默认值」 */
	path: string;
	title: string;
	description: string;
	date: ProfileDate;
	types: number[];
	status: number;
}

/** 投影需要读取的系列配置字段（不含季与集） */
export type SeriesProfileStore = Pick<
	SeriesStoreStruct,
	'mainSeasonId' | 'seasons' | 'title' | 'description' | 'date' | 'types' | 'status'
>;

/**
 * 找到指针指向的主季配置。
 *
 * 指针为空、或指向本系列不存在的季时返回 `undefined`，调用方据此回落系列默认值。
 * 不使用 `throw`：悬空指针是「用户删了季但配置文件被手改」的脏数据，
 * 抛错会让整个系列读不出来，而这里只需要一次静默回落。
 */
export function findMainSeason(store: SeriesProfileStore): MainSeasonProfile | undefined {
	if (!store.mainSeasonId) {
		return void 0;
	}
	return store.seasons.find((season) => season.id === store.mainSeasonId);
}

/**
 * 季标题是否「真的被设置过」。
 *
 * 季标题的默认值就是季目录名（`第 1 季`），而系列标题的默认值是系列目录名。
 * 不做这个判定，第一次同步一个「只填了集标题」的条目就会让首页卡片标题变成「第 1 季」。
 */
export function isSeasonTitleSet(season: Pick<MainSeasonProfile, 'title' | 'path'>) {
	const title = season.title.trim();
	return Boolean(title) && title !== season.path;
}

/** 日期是否有完整的年月；缺任意一项都视为未设置 */
export function hasSeasonDate(date: ProfileDate | undefined): date is [number, number] {
	return typeof date?.[0] === 'number' && typeof date?.[1] === 'number';
}

export function pickSeriesTitle(store: SeriesProfileStore) {
	const season = findMainSeason(store);
	return season && isSeasonTitleSet(season) ? season.title : store.title;
}

export function pickSeriesDescription(store: SeriesProfileStore) {
	const season = findMainSeason(store);
	const description = season?.description.trim() ?? '';
	return description || store.description;
}

export function pickSeriesDate(store: SeriesProfileStore): ProfileDate {
	const season = findMainSeason(store);
	if (season && hasSeasonDate(season.date)) {
		return season.date;
	}
	return store.date;
}

export function pickSeriesTypes(store: SeriesProfileStore) {
	const season = findMainSeason(store);
	return season?.types.length ? season.types : store.types;
}

export function pickSeriesStatus(store: SeriesProfileStore) {
	const season = findMainSeason(store);
	// 0 是「未设置」哨兵，不是可写状态，不能拿它覆盖系列默认值
	return season && season.status ? season.status : store.status;
}
