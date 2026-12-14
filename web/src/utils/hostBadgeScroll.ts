/** 循环位移必须跨过一整份文字和间隔，第二份文字才能无缝接到首帧。 */
export function hostBadgeLoopDistance(textWidth: number, viewportWidth: number, gap: number) {
	return textWidth > viewportWidth ? textWidth + gap : 0;
}
