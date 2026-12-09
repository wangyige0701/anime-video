/**
 * 季资料的「有没有自己的内容」判定（前后端共用）。
 *
 * 系列展示字段（标题/简介/日期/类型/状态）按主季**逐字段**投影，见
 * `server/data/main-season.ts`：主季某字段没设置时保留系列默认值。
 *
 * 详情页的主季切换器只列**有资料可投影**的季：列一个全空的季，切过去页头一点都不变，
 * 那就是个假选项。因此「算不算有资料」必须与投影用同一套判据——两处各写一份，
 * 迟早出现「下拉里能选、选完页面没反应」或反过来的分叉。
 *
 * 判据依赖「默认标题」：季目录名（标题等于目录名就是没设置），必要时再加所属系列的名字
 * （合并成员的季标题常常就是它所属系列的名字）。服务端手里的是目录名
 * （`SeasonStoreStruct.path`），前端拿到的是绝对路径，因此由调用方显式传入，不做路径推断。
 *
 * 与 `subjectIds` 无关：季的资料可以来自 Bangumi 同步，也可以是用户手填；
 * 绑定只决定「能不能再同步」，不决定「有没有资料」。
 */
export type ProfileDate = [year?: number, month?: number];

/** 判定需要的最小季字段：服务端 `SeasonStoreStruct` 与前端 `Season` 都能直接喂进来 */
export interface SeasonProfileSource {
	title: string;
	description: string;
	date: ProfileDate;
	types: number[];
	status: number;
}

/**
 * 季标题是否「真的被设置过」。
 *
 * 季标题的默认值就是季目录名（`第 1 季`），而系列标题的默认值是系列目录名。
 * 不做这个判定，第一次同步一个「只填了集标题」的条目就会让首页卡片标题变成「第 1 季」。
 *
 * `defaults` 可以给多个基准：合并成员的季标题通常就是它所属系列的名字，
 * 那也不是「这一季自己的名字」，同样不该覆盖主系列标题。
 */
export function isSeasonTitleSet(title: string, ...defaults: string[]) {
	const value = title.trim();
	return Boolean(value) && !defaults.includes(value);
}

/** 日期是否有完整的年月；缺任意一项都视为未设置 */
export function hasSeasonDate(date: ProfileDate | undefined): date is [number, number] {
	return typeof date?.[0] === 'number' && typeof date?.[1] === 'number';
}

/**
 * 该季是否至少有一个字段会在投影时覆盖系列默认值。
 *
 * 空串 / 空白 / 缺月份 / 空数组 / 状态 0 都是「未设置」哨兵，不算资料：
 * 它们投影后不会改变页头任何一个字。
 *
 * `defaults` 与 `isSeasonTitleSet()` 同义：跨系列时把「所属系列的名字」也算作默认标题。
 */
export function hasSeasonProfile(season: SeasonProfileSource, ...defaults: string[]) {
	return (
		isSeasonTitleSet(season.title, ...defaults) ||
		season.description.trim().length > 0 ||
		hasSeasonDate(season.date) ||
		season.types.length > 0 ||
		season.status !== 0
	);
}
