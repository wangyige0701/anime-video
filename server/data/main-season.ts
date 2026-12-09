/**
 * 主季投影：系列展示字段的来源解析。
 *
 * 系列自身的标题/简介/日期/类型/状态只是「默认值」，真正的来源是它指向的主季
 * （`Series.mainSeasonId`）。这里把「怎么取、取不到怎么回落」收敛成一组纯函数，
 * 数据层的 `readers` 只负责把它们接到 DTO 上，避免规则散落到 controller 与前端。
 *
 * 四条不变式：
 * 1. **只读派生**：投影永不写回系列配置，主季被删/指针悬空时系列自动回到自身默认值，
 *    所以「恢复原数据」不需要备份、不需要迁移。
 * 2. **逐字段判定**：主季的某个字段「没设置」时保留系列默认值，不用空值把系列覆盖成空。
 * 3. **不做智能补位**：指针指不到就回落自身，不自动改指到别的季。
 * 4. **来源可以跨系列**：指针允许指向合并成员系列的季（`mergedIds` 里的系列），
 *    此时由 `Series.resolveMainSeasonSource()` 把那一季的资料解析成本文件的
 *    `MainSeasonSource`，纯函数本身不加载别的系列。
 *
 * 跨系列带来的额外规则：成员季的标题通常就是**它所属系列的名字**（同步写进去的
 * 「XX 第二季」），那不是「这一季自己的名字」。`MainSeasonSource.defaultTitles` 因此是
 * 一个列表（季目录名 + 所属系列标题），标题等于其中任何一个都视为默认值——
 * 否则把「第二季」设为主季会让合并组的标题、首页卡片标题一起变成「XX 第二季」。
 */
import type { SeasonStoreStruct, SeriesStoreStruct } from '~types/videos';
import type { ProfileDate } from '~shared/season-profile';
import { hasSeasonDate, isSeasonTitleSet } from '~shared/season-profile';

/**
 * 「这个字段算不算设置过」的判据在共享层（`shared/season-profile.ts`）：
 * 前端的主季切换器要用同一套规则筛候选季，两处各写一份必然分叉。
 * 这里只负责把它们接到投影上，不再重复定义。
 */

/** 投影需要读取的季配置字段 */
export type MainSeasonFields = Pick<SeasonStoreStruct, 'title' | 'description' | 'date' | 'types' | 'status'>;

/** 投影的资料来源：可以是本系列的季，也可以是合并成员系列的季（已解析成纯数据） */
export interface MainSeasonSource extends MainSeasonFields {
	/**
	 * 判定标题是否为「默认值」的基准。
	 *
	 * 本系列的季：只有季目录名；合并成员的季：季目录名 + 该季所属系列的标题。
	 */
	defaultTitles: string[];
}

/**
 * 投影需要读取的系列配置字段（不含季与集）。
 *
 * 调用方传的是**系列默认值**：`Series` 负责把指针解析成 `MainSeasonSource`
 * （可能在合并成员系列里），纯函数只做逐字段覆盖与回落。
 */
export type SeriesProfileStore = Pick<SeriesStoreStruct, 'title' | 'description' | 'date' | 'types' | 'status'>;

/** 把季配置包装成投影来源 */
export function mainSeasonSourceOf(season: MainSeasonFields & { path: string }, ...defaultTitles: string[]) {
	return { ...season, defaultTitles: [season.path, ...defaultTitles] } satisfies MainSeasonSource;
}

/** 标题是否真的被这一季设置过（不是目录名、也不是所属系列的名字） */
function hasOwnTitle(season: MainSeasonSource) {
	return isSeasonTitleSet(season.title, ...season.defaultTitles);
}

export function pickSeriesTitle(store: Pick<SeriesStoreStruct, 'title'>, season?: MainSeasonSource) {
	return season && hasOwnTitle(season) ? season.title : store.title;
}

export function pickSeriesDescription(store: Pick<SeriesStoreStruct, 'description'>, season?: MainSeasonSource) {
	const description = season?.description.trim() ?? '';
	return description || store.description;
}

export function pickSeriesDate(store: Pick<SeriesStoreStruct, 'date'>, season?: MainSeasonSource): ProfileDate {
	if (season && hasSeasonDate(season.date)) {
		return season.date;
	}
	return store.date;
}

export function pickSeriesTypes(store: Pick<SeriesStoreStruct, 'types'>, season?: MainSeasonSource) {
	return season?.types.length ? season.types : store.types;
}

export function pickSeriesStatus(store: Pick<SeriesStoreStruct, 'status'>, season?: MainSeasonSource) {
	// 0 是「未设置」哨兵，不是可写状态，不能拿它覆盖系列默认值
	return season && season.status ? season.status : store.status;
}
