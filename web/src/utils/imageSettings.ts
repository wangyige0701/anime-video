/**
 * 图片压缩阈值（设置页滑块）的取值规则。
 *
 * 阈值语义：**原图体积超过它才压缩**。它不参与「压到多大」的计算（那由显示尺寸决定），
 * 只决定「值不值得压」——一张 60KB 的 400px 封面再压一次只会掉质量。
 *
 * 下限 50KB 是刻意留的：允许用户把阈值调低，但不能调成 0，否则小图标、渐变底
 * 这类本来就没有收益的图也要过一遍解码与重编码。
 */
export const IMAGE_MIN_BYTES = {
	/** 滑块下限：低于 50KB 的图压不出可见收益 */
	min: 50 * 1024,
	/** 滑块上限：2000KB 基本覆盖片库里所有海报，且与步长对齐 */
	max: 2000 * 1024,
	/** 步长 10KB：再细的档位在滑块上拖不出来 */
	step: 10 * 1024,
	/** 默认值与 `IMAGE_BUDGET.defaultMinBytes` 一致 */
	default: 200 * 1024,
} as const;

/** 设置表里的存储键 */
export const IMAGE_SETTINGS_KEY = 'image:min-compress-bytes';

/**
 * 把任意来源的值收敛成合法阈值。
 *
 * 旧版本、手改存储、滑块回调都可能给到越界值或非数字；统一在这里夹取并对齐步长，
 * 保证 UI 与压缩逻辑拿到的是同一份数字。
 */
export function normalizeImageMinBytes(value: unknown) {
	const numeric = typeof value === 'number' && Number.isFinite(value) ? value : IMAGE_MIN_BYTES.default;
	const clamped = Math.min(IMAGE_MIN_BYTES.max, Math.max(IMAGE_MIN_BYTES.min, numeric));
	const steps = Math.round((clamped - IMAGE_MIN_BYTES.min) / IMAGE_MIN_BYTES.step);
	const aligned = IMAGE_MIN_BYTES.min + steps * IMAGE_MIN_BYTES.step;
	// 对齐后仍可能越过上限（四舍五入到整步），再夹一次
	return Math.min(IMAGE_MIN_BYTES.max, aligned);
}

/** 设置页的展示文案：以 KB 为单位，整数字符串 */
export function describeImageMinBytes(bytes: number) {
	return `${Math.round(bytes / 1024)} KB`;
}
