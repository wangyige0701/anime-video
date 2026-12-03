import { describe, expect, it } from 'vitest';
import {
	GESTURE_AXIS_THRESHOLD,
	GESTURE_VOLUME_STEP_DISTANCE,
	resolveGestureAxis,
	resolveSeekTarget,
	resolveVolumeSteps,
} from '../../web/src/video/gesture';

describe('resolveGestureAxis', () => {
	it('小位移不锁定方向，交给点击处理', () => {
		expect(resolveGestureAxis(3, 5)).toBeNull();
		expect(resolveGestureAxis(-7, 7)).toBeNull();
	});

	it('横向位移更大时锁定进度拖动', () => {
		expect(resolveGestureAxis(GESTURE_AXIS_THRESHOLD, 0)).toBe('seek');
		expect(resolveGestureAxis(-40, 12)).toBe('seek');
	});

	it('纵向位移更大时锁定音量', () => {
		expect(resolveGestureAxis(5, -30)).toBe('volume');
		expect(resolveGestureAxis(0, GESTURE_AXIS_THRESHOLD)).toBe('volume');
	});
});

describe('resolveSeekTarget', () => {
	it('横向位移按整屏对应整段时长换算', () => {
		expect(resolveSeekTarget(0, 180, 360, 1200)).toBe(600);
		expect(resolveSeekTarget(600, 180, 360, 1200)).toBe(1200);
	});

	it('往回拖减少时间', () => {
		expect(resolveSeekTarget(600, -180, 360, 1200)).toBe(0);
		expect(resolveSeekTarget(900, -90, 360, 1200)).toBe(600);
	});

	it('越界收敛到 0..duration', () => {
		expect(resolveSeekTarget(1000, 400, 360, 1200)).toBe(1200);
		expect(resolveSeekTarget(10, -400, 360, 1200)).toBe(0);
	});

	it('时长或宽度未知时保持原位', () => {
		expect(resolveSeekTarget(120, 100, 0, 1200)).toBe(120);
		expect(resolveSeekTarget(120, 100, 360, 0)).toBe(120);
		expect(resolveSeekTarget(120, 100, 360, Number.NaN)).toBe(120);
	});
});

describe('resolveVolumeSteps', () => {
	it('不足一格不动，跨过一格才算', () => {
		expect(resolveVolumeSteps(0)).toBe(0);
		expect(resolveVolumeSteps(GESTURE_VOLUME_STEP_DISTANCE - 1)).toBe(0);
		expect(resolveVolumeSteps(GESTURE_VOLUME_STEP_DISTANCE)).toBe(1);
		expect(resolveVolumeSteps(GESTURE_VOLUME_STEP_DISTANCE * 3 + 5)).toBe(3);
	});

	it('下滑为负，快速滑动可以一次跨多格', () => {
		expect(resolveVolumeSteps(-GESTURE_VOLUME_STEP_DISTANCE)).toBe(-1);
		expect(resolveVolumeSteps(-GESTURE_VOLUME_STEP_DISTANCE * 4)).toBe(-4);
	});

	it('非法位移按 0 处理', () => {
		expect(resolveVolumeSteps(Number.NaN)).toBe(0);
		expect(resolveVolumeSteps(Number.POSITIVE_INFINITY)).toBe(0);
	});
});
