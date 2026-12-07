/**
 * 详情页可编辑的「资料字段」表面。
 *
 * 系列详情页与季详情页的元数据区（类型 / 状态 / 上线时间 / 简介）是同一套控件，
 * 只是写入目标不同：系列走四个单字段端点，季走 `PUT /season/:seasonId/profile`。
 * 因此两端都实现这一组字段与方法，组件只认这个接口，不再写两套表单。
 *
 * 约定：
 * - `xxxRef` 是「该字段正在写库」的标记，组件用它显示 loading 并禁点；
 * - `update*` 内部已做乐观更新与失败回滚，调用方不需要 try/catch 后再回填；
 * - 清空语义统一为「写空值 / 0 / 空数组」，服务端负责还原默认标题与清除状态。
 */
export interface EditableProfile {
	/** 简介；空串 = 未填写（详情页展示时回落到所属系列） */
	readonly description: string;
	/** 上线时间 `[年, 月]`；空数组 = 未设置 */
	readonly date: [number?, number?];
	/** 类型 id 列表；空数组 = 未设置 */
	readonly types: number[];
	/** 状态；0 = 未设置 */
	readonly status: number;

	readonly descriptionRef: boolean;
	readonly dateRef: boolean;
	readonly typesRef: boolean;
	readonly statusRef: boolean;

	updateDescription(description: string): Promise<void>;
	updateDate(year: number, month: number): Promise<void>;
	removeDate(): Promise<void>;
	/** 整体覆盖类型集合（不是增量） */
	updateTypes(types: number[]): Promise<void>;
	updateStatus(status: number): Promise<void>;
	/** 清除状态，回到「未设置」 */
	removeStatus(): Promise<void>;
}

/**
 * 简介编辑的最小表面。
 *
 * `DetailDescription` 只需要「读当前简介」与「提交新简介」两件事，
 * 收窄到这两项后，系列与季都能直接复用它。
 */
export interface DescriptionTarget {
	readonly description: string;
	updateDescription(description: string): Promise<void>;
}
