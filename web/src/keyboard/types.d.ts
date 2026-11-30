export type KeyboardInfo = {
	key: string;
	alt?: boolean;
	ctrl?: boolean;
	shift?: boolean;
	meta?: boolean;
	/** 是否允许系统按键重复；默认 false，避免长按把开关类动作反复触发 */
	repeat?: boolean;
};
