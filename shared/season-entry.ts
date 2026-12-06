/**
 * 季条目与挂靠关系的纯函数（前后端共用）。
 *
 * 「是否独立展示」只在这里读 `asEntry`：缺省派生发生在服务端读取层一处
 * （`resolveSeasonConfig()` 补 `subjectIds` 非空即独立），前端与编排层都不要再各自推算，
 * 否则会出现「前端认为独立、服务端认为不独立」的分叉。
 */
export interface SeasonEntrySource {
	id: string;
	title: string;
	date: [year?: number, month?: number];
	status: number;
	types: number[];
	subjectIds: number[];
	asEntry: boolean;
	hostSeasonId: string;
}

/** 该季是否作为独立条目展示 */
export function isSeasonEntry(season: SeasonEntrySource) {
	return season.asEntry;
}

/**
 * 归一化挂靠目标。
 *
 * 不属于本系列、等于自身、或指向非独立季时，一律视为「并入系列」（空串）。
 * 读取层用它兜底悬空值（季被删除后旧引用不该阻断页面），写入层用它拒绝矛盾状态；
 * 但**不能用兜底代替迁移**——id 迁移时必须重映射 `hostSeasonId`，否则用户设的归属会被静默清掉。
 *
 * @param independentSeasonIds 同系列里**本身独立**的季 id；目标不在其中就回落到空串
 * @param selfId 当前季 id，指向自身同样视为空串
 */
export function normalizeHostSeasonId(
	hostSeasonId: string,
	independentSeasonIds: readonly string[] = [],
	selfId?: string,
) {
	if (!hostSeasonId || hostSeasonId === selfId) {
		return '';
	}
	return independentSeasonIds.includes(hostSeasonId) ? hostSeasonId : '';
}

/**
 * 归一化 Bangumi 条目绑定：只保留正整数，去重但保留顺序。
 *
 * 脏值（字符串、0、负数、重复项）不能进入绑定列表：主条目是数组首项，
 * 顺序即语义，静默重排会让「主条目决定标题与首选图」失效。
 */
export function normalizeSubjectIds(subjectIds: unknown): number[] {
	if (!Array.isArray(subjectIds)) {
		return [];
	}
	const result: number[] = [];
	for (const value of subjectIds) {
		if (Number.isInteger(value) && value > 0 && !result.includes(value)) {
			result.push(value);
		}
	}
	return result;
}
