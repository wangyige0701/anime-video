/** 7 张以内完整展示；更多时只保留当前附近 5 个圆点和页数，避免窄屏海报溢出。 */
export function visibleImageDots(images: readonly string[], activeIndex: number, limit = 5): string[] {
	if (images.length <= 7) {
		return [...images];
	}
	const start = Math.min(Math.max(0, activeIndex - Math.floor(limit / 2)), images.length - limit);
	return images.slice(start, start + limit);
}
