/**
 * 季资料的「有没有自己的内容」判定（前后端共用）。
 *
 * 系列展示字段里**只有简介 / 日期 / 类型 / 状态**按主季逐字段投影，见
 * `server/data/main-season.ts`：主季某字段没设置时保留系列默认值。
 *
 * **标题不参与投影**：系列标题与季标题互相独立，系列详情页始终渲染系列自己的标题，
 * 编辑系列标题也只写系列自身。标题的空与不空因此不构成「有资料」——
 * 只有标题的季被切过去，页头那四个字段一字不变，那就是个假选项。
 *
 * 详情页的主季切换器只列**有资料可投影**的季，所以「算不算有资料」必须与投影用同一套判据：
 * 两处各写一份，迟早出现「下拉里能选、选完页面没反应」或反过来的分叉。
 *
 * 与 `subjectIds` 无关：季的资料可以来自 Bangumi 同步，也可以是用户手填；
 * 绑定只决定「能不能再同步」，不决定「有没有资料」。
 */
export type ProfileDate = [year?: number, month?: number];

/** 判定需要的最小季字段：服务端 `SeasonStoreStruct` 与前端 `Season` 都能直接喂进来 */
export interface SeasonProfileSource {
	description: string;
	date: ProfileDate;
	types: number[];
	status: number;
}

/** 日期是否有完整的年月；缺任意一项都视为未设置 */
export function hasSeasonDate(date: ProfileDate | undefined): date is [number, number] {
	return typeof date?.[0] === 'number' && typeof date?.[1] === 'number';
}

/**
 * 该季是否至少有一个字段会在投影时覆盖系列默认值。
 *
 * 空白简介 / 缺月份 / 空数组 / 状态 0 都是「未设置」哨兵，不算资料：
 * 它们投影后不会改变页头任何一个字。
 */
export function hasSeasonProfile(season: SeasonProfileSource) {
	return (
		season.description.trim().length > 0 ||
		hasSeasonDate(season.date) ||
		season.types.length > 0 ||
		season.status !== 0
	);
}
