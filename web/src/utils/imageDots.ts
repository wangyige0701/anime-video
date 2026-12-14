/** 图片过多时只显示当前位置附近的圆点，避免分页器撑出海报宽度。 */
export function visibleImageDots(images: readonly string[], activeIndex: number, limit = 5): string[] {
	if (images.length <= 7) {
		return [...images];
	}
	const start = Math.min(Math.max(0, activeIndex - Math.floor(limit / 2)), images.length - limit);
	return images.slice(start, start + limit);
}
