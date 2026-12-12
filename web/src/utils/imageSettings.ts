/**
 * 图片压缩的两项本机设置：体积阈值 + 清晰度倍数。
 *
 * 阈值语义：**原图体积超过它才压缩**。它不参与「压到多大」的计算（那由显示尺寸决定），
 * 只决定「值不值得压」——一张 60KB 的 400px 封面再压一次只会掉质量。
 * 下限 50KB 是刻意留的：允许用户把阈值调低，但不能调成 0，否则小图标、渐变底
 * 这类本来就没有收益的图也要过一遍解码与重编码。
 *
 * 清晰度倍数：目标宽度 = **海报基准宽 220 × 倍数**（`IMAGE_BUDGET.posterWidth`），
 * 与容器实测宽度、屏幕像素密度都无关。它决定「压到多少像素」——2x 适合 2x 屏，
 * 3x 对高分屏与文字边缘更稳，代价是 blob 大致翻倍。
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
 * 清晰度倍数（目标像素 ÷ 容器 CSS 宽度）。
 *
 * 只算显示尺寸，不看原图大小——这是「大图压得狠、小图几乎不动」的来源：
 * 1366 宽的海报显示在 220px 容器里，2.5x 就是 550px（剩 40%）；400 宽的封面同样
 * 只在超出 25% 容差时才缩，实际原样保留。
 */
export const IMAGE_PIXEL_RATIO = {
	/** 下限：1x 只够 1x 屏，文字边缘会糊 */
	min: 1,
	/** 上限：4x 已经远超肉眼收益，再高只是撑体积 */
	max: 4,
	/** 步长 0.5：滑块上一档就是 0.5 倍 */
	step: 0.5,
	/** 默认 2.5x：2x 屏上留一点过采样，1080p/2K 屏都不会发虚 */
	default: 2.5,
} as const;

/** 清晰度倍数的存储键 */
export const IMAGE_PIXEL_RATIO_KEY = 'image:pixel-ratio';

/**
 * 把任意来源的阈值收敛成合法值。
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

/**
 * 把任意来源的倍数收敛成合法值：夹到 1–4、对齐 0.5。
 *
 * 与阈值一样，旧版本、手改存储、滑块回调都可能给到怪值，统一在这里收口。
 */
export function normalizeImagePixelRatio(value: unknown) {
	const numeric = typeof value === 'number' && Number.isFinite(value) ? value : IMAGE_PIXEL_RATIO.default;
	const clamped = Math.min(IMAGE_PIXEL_RATIO.max, Math.max(IMAGE_PIXEL_RATIO.min, numeric));
	const steps = Math.round((clamped - IMAGE_PIXEL_RATIO.min) / IMAGE_PIXEL_RATIO.step);
	return Math.min(IMAGE_PIXEL_RATIO.max, IMAGE_PIXEL_RATIO.min + steps * IMAGE_PIXEL_RATIO.step);
}

/** 设置页的展示文案：`2.5x` / `3x` */
export function describeImagePixelRatio(ratio: number) {
	return `${ratio}x`;
}

/** 设置页的展示文案：以 KB 为单位，整数字符串 */
export function describeImageMinBytes(bytes: number) {
	return `${Math.round(bytes / 1024)} KB`;
}
