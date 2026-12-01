/**
 * 距离滚动容器底部还剩多少像素。
 *
 * 单独抽出来是因为它有浮点陷阱：`clientHeight` 是取整值，而容器实际高度可能带小数
 * （手机上常见的 `1067.333`），浏览器允许的最大 `scrollTop` 同样带小数，
 * 于是 `scrollTop + clientHeight` 永远比 `scrollHeight` 少零点几像素，
 * 用「两者相等」判定到底会一次都不成立。调用方应传视觉高度并留出容差。
 *
 * 返回值可能为负（回弹或过滚），按「小于等于阈值即到底」判断即可。
 */
export function scrollHeightGap(scrollHeight: number, scrollTop: number, clientHeight: number) {
	return scrollHeight - (scrollTop + clientHeight);
}
