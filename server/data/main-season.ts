/**
 * 主季投影：系列展示字段的来源解析。
 *
 * 系列自身的**简介 / 日期 / 类型 / 状态**只是「默认值」，真正的来源是它指向的主季
 * （`Series.mainSeasonId`）。这里把「怎么取、取不到怎么回落」收敛成一组纯函数，
 * 数据层的 `readers` 只负责把它们接到 DTO 上，避免规则散落到 controller 与前端。
 *
 * **标题不在这张表里**：系列标题与季标题互相独立，详情页、首页卡片、导航一律用系列
 * 自己的标题，编辑也只写系列自身。季标题没有「等于目录名」还是「等于系列名」之分，
 * 那一整类特判因此不存在。
 *
 * 四条不变式：
 * 1. **只读派生**：投影永不写回系列配置，主季被删/指针悬空时系列自动回到自身默认值，
 *    所以「恢复原数据」不需要备份、不需要迁移。
 * 2. **逐字段判定**：主季的某个字段「没设置」时保留系列默认值，不用空值把系列覆盖成空。
 * 3. **不做智能补位**：指针指不到就回落自身，不自动改指到别的季。
 * 4. **来源可以跨系列**：指针允许指向合并成员系列的季（`mergedIds` 里的系列），
 *    此时由 `Series.resolveMainSeasonSource()` 把那一季的资料解析成本文件的
 *    `MainSeasonSource`，纯函数本身不加载别的系列。
 */
import type { SeasonStoreStruct, SeriesStoreStruct } from '~types/videos';
import type { ProfileDate } from '~shared/season-profile';
import { hasSeasonDate } from '~shared/season-profile';

/**
 * 「这个字段算不算设置过」的判据在共享层（`shared/season-profile.ts`）：
 * 前端的主季切换器要用同一套规则筛候选季，两处各写一份必然分叉。
 * 这里只负责把它们接到投影上，不再重复定义。
 */

/** 投影需要读取的季配置字段（标题不在其中） */
export type MainSeasonFields = Pick<SeasonStoreStruct, 'description' | 'date' | 'types' | 'status'>;

/** 投影的资料来源：可以是本系列的季，也可以是合并成员系列的季（已解析成纯数据） */
export type MainSeasonSource = MainSeasonFields;

/**
 * 投影需要读取的系列配置字段（不含标题、季与集）。
 *
 * 调用方传的是**系列默认值**：`Series` 负责把指针解析成 `MainSeasonSource`，
 * 纯函数只做逐字段覆盖与回落。
 */
export type SeriesProfileStore = Pick<SeriesStoreStruct, 'description' | 'date' | 'types' | 'status'>;

/** 把季配置包装成投影来源：只挑投影要用的四个字段，标题留在季自己那边 */
export function mainSeasonSourceOf(season: MainSeasonFields): MainSeasonSource {
	return {
		description: season.description,
		date: season.date,
		types: season.types,
		status: season.status,
	};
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
