import { describe, expect, it } from 'vitest';
import { visibleImageDots } from '../../web/src/utils/imageDots';

describe('详情图片圆点', () => {
	it('少量图片完整展示，空图集返回空数组', () => {
		expect(visibleImageDots([], 0)).toEqual([]);
		expect(visibleImageDots(['a', 'b'], 1)).toEqual(['a', 'b']);
	});

	it('图片过多时仅展示当前项附近五个圆点，并处理首尾', () => {
		const images = Array.from({ length: 12 }, (_, index) => String(index));
		expect(visibleImageDots(images, 0)).toEqual(['0', '1', '2', '3', '4']);
		expect(visibleImageDots(images, 6)).toEqual(['4', '5', '6', '7', '8']);
		expect(visibleImageDots(images, 11)).toEqual(['7', '8', '9', '10', '11']);
	});
});
