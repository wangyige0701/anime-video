/**
 * 遮罩手势的判定与换算。
 *
 * 同一根手指上的手势是有歧义的：只有位移超过阈值才能确定方向，否则一次点击会被
 * 当成微小拖动。这里只放纯计算，事件绑定与状态留在 hook 与组件里。
 */

/** 位移超过该值才锁定方向；低于它仍按点击处理 */
export const GESTURE_AXIS_THRESHOLD = 8;
/**
 * 音量手势每跨过这么多像素走一格。
 *
 * 原先只在松手时按总位移判断一次，滑多远都只动一格；改成按格累计后，
 * 滑过 32px 加一格，一屏高度约能走 20 格，符合「滑多少改多少」的直觉。
 */
export const GESTURE_VOLUME_STEP_DISTANCE = 32;

/**
 * 纵向位移换算成音量格数。
 *
 * 传入「起点减当前点」的位移（向上为正）。返回值是**累计**格数，调用方与上次的
 * 值相减得到本次该走几格——快速滑动时一次 move 可能跨好几格，不能只按 ±1 处理。
 */
export function resolveVolumeSteps(deltaY: number) {
	if (!Number.isFinite(deltaY)) {
		return 0;
	}
	return Math.trunc(deltaY / GESTURE_VOLUME_STEP_DISTANCE);
}

export type GestureAxis = 'seek' | 'volume';

/** 按位移较大的方向锁定手势；未超过阈值时返回 null（交给 click） */
export function resolveGestureAxis(deltaX: number, deltaY: number): GestureAxis | null {
	const x = Math.abs(deltaX);
	const y = Math.abs(deltaY);
	if (x < GESTURE_AXIS_THRESHOLD && y < GESTURE_AXIS_THRESHOLD) {
		return null;
	}
	return x >= y ? 'seek' : 'volume';
}

/**
 * 横向拖动的目标时间。
 *
 * 整屏宽度对应整段时长：拖过一屏就是拖过全集，与「在进度条上横向滑动」是同一套直觉。
 * 越界收敛到 `0..duration`；时长未知时不做换算，避免手指一动就跳到 0。
 */
export function resolveSeekTarget(startTime: number, deltaX: number, width: number, duration: number) {
	if (!(width > 0) || !(duration > 0)) {
		return startTime;
	}
	const target = startTime + (deltaX / width) * duration;
	return Math.min(Math.max(target, 0), duration);
}
