/**
 * 把指针横坐标换算成进度条上的 0..1 比例。
 *
 * 指针落在轨道左右之外时收敛到边界，宽度非法（元素未布局、隐藏）时返回 null，
 * 由调用方跳过本次 hover/点击，避免除零和时间跳变。
 */
export function getTimelineRatio(clientX: number, left: number, width: number): number | null {
	if (!Number.isFinite(clientX) || !Number.isFinite(left) || !Number.isFinite(width) || width <= 0) {
		return null;
	}
	const ratio = (clientX - left) / width;
	return Math.min(Math.max(ratio, 0), 1);
}
