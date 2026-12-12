import { describe, expect, it } from 'vitest';
import { IMAGE_BUDGET, displayTargetWidth, planImageCompression } from '../../web/src/utils/imageCompress';

/**
 * 展示图的压缩预算。
 *
 * 这几个数直接决定「清不清晰」和「压没压对」：目标尺寸算小了高分屏会糊，算大了
 * 体积下不来、失真也还在；切换阈值也是同一个道理（200KB 以下重编码是纯损失）。
 * 因此规则全部钉在纯函数里，用用例锁住边界。
 */
describe('displayTargetWidth', () => {
	/**
	 * 这个用例守着「同一张原图只有一份 blob」的前提：
	 * 目标宽度与容器无关，列表 183px 与详情 220px 必须算出同一个值。
	 */
	it('按海报基准宽 × 倍数算，与容器宽度无关', () => {
		expect(IMAGE_BUDGET.posterWidth).toBe(220);
		// 220 × 2.5 = 550：直接就是它，不往任何「档位」上凑
		expect(displayTargetWidth(2.5)).toBe(550);
	});

	it('倍数越高目标越大，且夹在 1–4', () => {
		expect(displayTargetWidth(1)).toBe(IMAGE_BUDGET.minWidth);
		expect(displayTargetWidth(2)).toBe(440);
		expect(displayTargetWidth(3)).toBe(660);
		expect(displayTargetWidth(4)).toBe(880);
		expect(displayTargetWidth(8)).toBe(displayTargetWidth(4));
		expect(displayTargetWidth(0)).toBe(displayTargetWidth(1));
	});

	it('默认倍数取 2.5，与设置页默认值一致', () => {
		expect(displayTargetWidth()).toBe(displayTargetWidth(IMAGE_BUDGET.defaultPixelRatio));
	});
});

describe('planImageCompression', () => {
	/** 1366×1948 的大图，目标 550 宽（默认 2.5x 的唯一取值） */
	const poster = { bytes: 900 * 1024, naturalWidth: 1366, naturalHeight: 1948, targetWidth: 550 };

	it('原图比目标宽时缩到目标，高度按比例', () => {
		const plan = planImageCompression(poster);
		expect(plan.needed).toBe(true);
		expect(plan.width).toBe(550);
		expect(plan.height).toBe(Math.round((550 * 1948) / 1366));
	});

	it('目标越大，缩得越少', () => {
		expect(planImageCompression({ ...poster, targetWidth: 440 }).width).toBe(440);
		expect(planImageCompression({ ...poster, targetWidth: 960 }).width).toBe(960);
	});

	it('目标宽度有上下限', () => {
		// 超宽横幅：目标 2048 封顶
		expect(
			planImageCompression({
				bytes: 4 * 1024 * 1024,
				naturalWidth: 6000,
				naturalHeight: 2000,
				targetWidth: IMAGE_BUDGET.maxSide,
			}).width,
		).toBe(IMAGE_BUDGET.maxSide);
		// 极小目标：不低于 240，避免高分屏上被压糊
		expect(
			planImageCompression({ ...poster, bytes: 4 * 1024 * 1024, targetWidth: IMAGE_BUDGET.minWidth }).width,
		).toBe(IMAGE_BUDGET.minWidth);
	});

	it('小于体积预算、尺寸也接近目标的图不压', () => {
		// 400px 的封面放进 550 的目标：没超出 1.25 倍容差，重编码是纯损失
		const plan = planImageCompression({
			bytes: IMAGE_BUDGET.defaultMinBytes - 1,
			naturalWidth: 400,
			naturalHeight: 560,
			targetWidth: 550,
		});
		expect(plan).toEqual({ needed: false, width: 400, height: 560 });
	});

	it('体积刚好到预算就开始压（边界含等于之上），但不放大小图', () => {
		const plan = planImageCompression({
			bytes: IMAGE_BUDGET.defaultMinBytes + 1,
			naturalWidth: 400,
			naturalHeight: 560,
			targetWidth: 550,
		});
		expect(plan.needed).toBe(true);
		// 原图比目标窄：不放大，只重编码
		expect(plan.width).toBe(400);
		expect(plan.height).toBe(560);
	});

	it('体积阈值可由设置页覆盖：调高后同一张图不再压', () => {
		const image = { bytes: 300 * 1024, naturalWidth: 400, naturalHeight: 560, targetWidth: 550 };
		expect(planImageCompression(image).needed).toBe(true);
		expect(planImageCompression({ ...image, minBytes: 1024 * 1024 }).needed).toBe(false);
	});

	it('尺寸远大于目标时即使体积小也压（失真来自尺寸，不是体积）', () => {
		const plan = planImageCompression({
			bytes: 80 * 1024,
			naturalWidth: 3000,
			naturalHeight: 4000,
			targetWidth: 550,
		});
		expect(plan.needed).toBe(true);
		expect(plan.width).toBe(550);
	});

	it('尺寸没测出来（隐藏容器）时不动它', () => {
		expect(planImageCompression({ ...poster, targetWidth: 0 }).needed).toBe(false);
		expect(planImageCompression({ ...poster, naturalWidth: 0 }).needed).toBe(false);
	});
});
