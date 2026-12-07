import type { DescriptionTarget, EditableProfile } from '@/data/profile';

/**
 * 季资料的「展示回落」。
 *
 * 季的字段可能整块没填（老数据、或者用户只同步了某一季）。此时详情页不应该显示一片空白：
 * 列表条目早就在 `entries.ts` 里回落到系列主节点，详情页必须用同一套规则，
 * 否则会出现「列表有日期、详情空白」。
 *
 * 回落**只影响展示与这四个控件的初始值**：编辑仍然只写季字段，写空就是清空季字段、
 * 之后继续回落——不会把系列的值复制进季。
 */
export interface ProfileFallback {
	description?: string;
	date?: [number?, number?];
	types?: number[];
	status?: number;
}

/** 季侧需要的最小字段与方法：故意收窄成结构化类型，纯函数用例可以直接喂假对象 */
export interface SeasonProfileSource {
	description: string;
	date: [number?, number?];
	types: number[];
	status: number;
	descriptionRef: boolean;
	dateRef: boolean;
	typesRef: boolean;
	statusRef: boolean;
	updateDescription(description: string): Promise<void>;
	updateDate(year: number, month: number): Promise<void>;
	removeDate(): Promise<void>;
	updateTypes(types: number[]): Promise<void>;
	updateStatus(status: number): Promise<void>;
	removeStatus(): Promise<void>;
}

function hasDate(date: [number?, number?] | undefined): date is [number, number] {
	return typeof date?.[0] === 'number' && typeof date?.[1] === 'number';
}

/**
 * 把「季 + 所属系列」包装成详情页需要的资料表面。
 *
 * 元数据控件（类型 / 状态 / 上线时间 / 简介）只认 `EditableProfile`，
 * 系列详情页直接传 `Series`，季详情页传这个包装对象：两者对控件完全一致，
 * 但写入口不同（季走聚合端点）。
 */
export function createSeasonProfile(season: SeasonProfileSource, fallback: ProfileFallback = {}): EditableProfile {
	return {
		get description() {
			return season.description || fallback.description || '';
		},
		get date() {
			return hasDate(season.date) ? season.date : (fallback.date ?? []);
		},
		get types() {
			// 类型是数组，空数组表示「未设置」，与筛选层把 `[]` 当作「不限」一致
			return season.types.length ? season.types : (fallback.types ?? []);
		},
		get status() {
			// 0 是「未设置」哨兵，不是可写状态
			return season.status || fallback.status || 0;
		},
		get descriptionRef() {
			return season.descriptionRef;
		},
		get dateRef() {
			return season.dateRef;
		},
		get typesRef() {
			return season.typesRef;
		},
		get statusRef() {
			return season.statusRef;
		},
		updateDescription: (description: string) => season.updateDescription(description),
		updateDate: (year: number, month: number) => season.updateDate(year, month),
		removeDate: () => season.removeDate(),
		updateTypes: (types: number[]) => season.updateTypes(types),
		updateStatus: (status: number) => season.updateStatus(status),
		removeStatus: () => season.removeStatus(),
	};
}

/**
 * 未加载时的空资料。
 *
 * 季详情页首帧还没拿到数据，但元数据控件已经渲染——此时必须有一个「什么都不显示、
 * 写了也不发请求」的实现，否则控件读 `season.types.length` 会因为季还是空对象而抛错。
 * 加载完成后立刻换成 `createSeasonProfile()` 的结果。
 */
export function emptyProfile(): EditableProfile {
	const noop = async () => {};
	return {
		description: '',
		date: [],
		types: [],
		status: 0,
		descriptionRef: false,
		dateRef: false,
		typesRef: false,
		statusRef: false,
		updateDescription: noop,
		updateDate: noop,
		removeDate: noop,
		updateTypes: noop,
		updateStatus: noop,
		removeStatus: noop,
	};
}

/** 取资料回落来源：系列主节点的简介 / 日期 / 类型 / 状态 */
export function profileFallbackOf(series: {
	description?: string;
	date?: [number?, number?];
	types?: number[];
	status?: number;
}): ProfileFallback {
	return {
		description: series.description ?? '',
		date: series.date ?? [],
		types: series.types ?? [],
		status: series.status ?? 0,
	};
}

/** 简介控件的最小表面：季详情页把包装对象直接交给 `DetailDescription` */
export function descriptionTargetOf(profile: EditableProfile): DescriptionTarget {
	return profile;
}
