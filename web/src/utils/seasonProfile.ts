import type { DescriptionTarget, EditableProfile } from '@/data/profile';
import { hasSeasonProfile } from '~shared/season-profile';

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

/**
 * 主季候选的判定。
 *
 * 详情页顶部的标题/简介/日期/类型/状态来自主季（服务端逐字段投影），所以下拉里能选的季
 * 必须**至少有一个字段会覆盖系列默认值**——列一个全空的季，切过去页头一字不变，是个假选项。
 *
 * 判据（`hasSeasonProfile`）与服务端投影、接口校验共用同一份实现，不在这里另写一套：
 * 前端认为是空、服务端能投影出东西，就会出现「下拉里没有它、页头却显示它的资料」。
 *
 * 与 `subjectIds` 无关：季资料可以是同步来的，也可以是用户手填的。
 * 早先只认「已绑定 Bangumi 的季」，结果整个库里 42 个多季系列一个有绑定都没有，
 * 切换器在任何页面都不渲染。
 */
export interface MainSeasonSource {
	id: string;
	/** 季目录绝对路径：目录名要从最后一段取，服务端手里存的才是目录名 */
	path: string;
	title: string;
	description: string;
	date: [number?, number?];
	types: number[];
	status: number;
	/**
	 * 季所属系列的名字（合并成员的季才有）。
	 *
	 * 成员季的标题常常就是它所属系列的名字（同步写进去的「XX 第二季」），那不是
	 * 「这一季自己的名字」：服务端投影会把它当默认标题。这里必须用同一套判据，
	 * 否则下拉里会出现一个「选了也什么都不变」的选项。
	 */
	ownerTitle?: string;
}

/** 绝对路径的最后一段就是季目录名，用于判「标题是不是还是默认值」 */
function directoryNameOf(path: string) {
	const segments = path.split(/[\\/]/).filter(Boolean);
	return segments[segments.length - 1] ?? '';
}

/** 这一季有没有资料可投影（判据与服务端接口、投影同一份，含「标题等于所属系列名」的情况） */
export function isMainSeasonSelectable(season: MainSeasonSource) {
	const defaults = [directoryNameOf(season.path)];
	if (season.ownerTitle) {
		defaults.push(season.ownerTitle);
	}
	return hasSeasonProfile(season, ...defaults);
}

/**
 * 主季下拉的选项。
 *
 * 入参是**详情页上能看到的全部季**（本系列 + 合并成员系列）：合并组的成员季同样可以被选，
 * 服务端按 `mergedIds` 认归属，资料仍写回那一季自己的文件。
 *
 * 选项名用**季标题**，不用「第 N 季」：季里不全是按顺序编的正片，OVA / 特别篇 / 剧场版
 * 常常单独占一季，编号既排不出它们的关系，也看不出那是哪一季。标题为空时才退回位置编号。
 *
 * 指针当前指向的那一季即使没资料也保留：否则 `el-select` 找不到匹配项，会把季 id
 * 原样显示在框里。顺序沿用传入顺序（季的展示顺序），不重排。
 */
export function mainSeasonOptions(seasons: MainSeasonSource[], mainSeasonId = '') {
	return seasons
		.map((season, index) => ({ season, index }))
		.filter(({ season }) => season.id === mainSeasonId || isMainSeasonSelectable(season))
		.map(({ season, index }) => ({
			id: season.id,
			label: season.title.trim() || `第 ${index + 1} 季`,
		}));
}
