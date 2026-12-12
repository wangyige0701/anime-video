import { describe, expect, it } from 'vitest';
import { IMAGE_BUDGET, bucketImageWidth, planImageCompression } from '../../web/src/utils/imageCompress';

/**
 * 展示图的压缩预算。
 *
 * 这几个数直接决定「清不清晰」和「压没压对」：目标尺寸算小了高分屏会糊，算大了
 * 体积下不来、失真也还在；切换阈值也是同一个道理（200KB 以下重编码是纯损失）。
 * 因此规则全部钉在纯函数里，用用例锁住边界。
 */
describe('bucketImageWidth', () => {
	it('向上对齐到阶梯：列表 366 与详情页 440 落到同一档', () => {
		expect(bucketImageWidth(366)).toBe(440);
		expect(bucketImageWidth(440)).toBe(440);
	});

	it('两端夹取：低于下限取 240，高于上限取 2048', () => {
		expect(bucketImageWidth(40)).toBe(IMAGE_BUDGET.minWidth);
		expect(bucketImageWidth(6000)).toBe(IMAGE_BUDGET.maxSide);
	});

	it('阶梯本身是单调递增的，不会把大容器映射到更小的档', () => {
		const steps = IMAGE_BUDGET.widthSteps;
		expect([...steps].sort((a, b) => a - b)).toEqual([...steps]);
		expect(new Set(steps).size).toBe(steps.length);
		expect(bucketImageWidth(500)).toBe(560);
	});
});

describe('planImageCompression', () => {
	/** 列表卡片：183px 宽，2x 屏 */
	const card = { bytes: 900 * 1024, naturalWidth: 1366, naturalHeight: 1948, displayWidth: 183 };

	it('按显示尺寸 × DPR 对齐到宽度阶梯，高度按比例', () => {
		const plan = planImageCompression({ ...card, devicePixelRatio: 2 });
		expect(plan.needed).toBe(true);
		// 183 × 2 = 366 → 向上取到 440 这一档
		expect(plan.width).toBe(440);
		expect(plan.height).toBe(Math.round((440 * 1948) / 1366));
	});

	it('DPR 超过 2 不再放大目标：3x 屏多出来的像素看不出来', () => {
		expect(planImageCompression({ ...card, devicePixelRatio: 3 }).width).toBe(
			planImageCompression({ ...card, devicePixelRatio: 2 }).width,
		);
		// 1x 屏上 183px 的卡片按 240 的宽度下限取，不留一档更小的尺寸
		expect(planImageCompression({ ...card, devicePixelRatio: 1 }).width).toBe(IMAGE_BUDGET.minWidth);
	});

	it('目标宽度有上下限', () => {
		// 超宽横幅：2048 封顶
		expect(
			planImageCompression({
				bytes: 4 * 1024 * 1024,
				naturalWidth: 6000,
				naturalHeight: 2000,
				displayWidth: 1200,
				devicePixelRatio: 2,
			}).width,
		).toBe(IMAGE_BUDGET.maxSide);
		// 极小容器：不低于 240，避免高分屏上被压糊
		expect(planImageCompression({ ...card, displayWidth: 40, devicePixelRatio: 1 }).width).toBe(
			IMAGE_BUDGET.minWidth,
		);
	});

	it('小于体积预算的图不压', () => {
		// 体积在预算内、尺寸也和目标接近（400px 对 366px，差 9%）
		const plan = planImageCompression({
			bytes: IMAGE_BUDGET.defaultMinBytes - 1,
			naturalWidth: 400,
			naturalHeight: 560,
			displayWidth: 183,
			devicePixelRatio: 2,
		});
		expect(plan).toEqual({ needed: false, width: 400, height: 560 });
	});

	it('体积刚好到预算就开始压（边界含等于之上）', () => {
		const plan = planImageCompression({
			bytes: IMAGE_BUDGET.defaultMinBytes + 1,
			naturalWidth: 400,
			naturalHeight: 560,
			displayWidth: 183,
			devicePixelRatio: 2,
		});
		expect(plan.needed).toBe(true);
		// 原图比目标窄：不放大，只重编码
		expect(plan.width).toBe(400);
		expect(plan.height).toBe(560);
	});

	it('体积阈值可由设置页覆盖：调高后同一张图不再压', () => {
		const image = {
			bytes: 300 * 1024,
			naturalWidth: 400,
			naturalHeight: 560,
			displayWidth: 183,
			devicePixelRatio: 2,
		};
		expect(planImageCompression(image).needed).toBe(true);
		expect(planImageCompression({ ...image, minBytes: 1024 * 1024 }).needed).toBe(false);
	});

	it('尺寸远大于目标时即使体积小也压（失真来自尺寸，不是体积）', () => {
		const plan = planImageCompression({
			bytes: 80 * 1024,
			naturalWidth: 3000,
			naturalHeight: 4000,
			displayWidth: 183,
			devicePixelRatio: 2,
		});
		expect(plan.needed).toBe(true);
		expect(plan.width).toBe(440);
	});

	it('尺寸没测出来（隐藏容器）时不动它', () => {
		expect(planImageCompression({ ...card, displayWidth: 0 }).needed).toBe(false);
		expect(planImageCompression({ ...card, naturalWidth: 0 }).needed).toBe(false);
	});
});
