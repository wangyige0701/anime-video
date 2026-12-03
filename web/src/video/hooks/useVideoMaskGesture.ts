import { onScopeDispose, toValue, type MaybeRefOrGetter } from 'vue';
import { resolveGestureAxis, resolveSeekTarget, resolveVolumeSteps, type GestureAxis } from '@/video/gesture';

type ElementTarget = MaybeRefOrGetter<HTMLElement | null | undefined>;

export interface SeekPreview {
	/** 拖动中的目标时间（秒） */
	target: number;
	/** 相对拖动起点的偏移，用于提示「+00:12 / -00:30」 */
	delta: number;
}

interface VideoMaskGestureOptions {
	/** 遮罩容器，用于把横向位移换算成时间 */
	container: ElementTarget;
	/** 控制器区域，手势落在这里时跳过，避免操作控制栏变成调音量 */
	excludedTarget: ElementTarget;
	getDuration: () => number;
	getCurrentTime: () => number;
	/**
	 * 纵向手势：左半屏是亮度、右半屏是音量（对齐 B 站）。
	 *
	 * `side` 在手指按下时就按 `startX` 定死，滑动中途换边不会串台；
	 * `count` 为本次要走的格数，快速滑动一次可能跨多格。
	 */
	onVerticalStep: (side: VerticalSide, direction: 1 | -1, count: number) => void;
	/** 横向手势锁定为进度拖动：先唤出控制栏，让用户看得到进度条在动 */
	onSeekStart: () => void;
	/** 拖动中的预览；传 null 表示结束或取消 */
	onSeekPreview: (preview: SeekPreview | null) => void;
	/** 松手时提交一次跳转，过程中不写 store，避免每帧触发分片请求 */
	onSeekCommit: (time: number) => void;
	/** 拖动结束（提交或取消）：恢复控制栏的自动隐藏计时 */
	onSeekEnd: () => void;
}

export type VerticalSide = 'left' | 'right';

interface TouchSession {
	identifier: number;
	startX: number;
	startY: number;
	currentX: number;
	currentY: number;
	axis: GestureAxis | null;
	startTime: number;
	width: number;
	/** 手指落点所在的半屏：左亮度、右音量，按下时定死 */
	side: VerticalSide;
	/** 已经累计走了几格（音量或亮度），与本次位移换算出的格数相减得到增量 */
	verticalSteps: number;
	/** 是否已经通知过控制栏；一次手势只唤出一次 */
	seekStarted: boolean;
}

/**
 * 遮罩层手势：滚轮与单指拖动。
 *
 * 方向锁定后互斥：横向为进度拖动，纵向按落点半屏分流（左亮度、右音量）。
 * 横向只在松手时提交一次跳转，
 * 拖动过程只更新预览——每次 `seek()` 都会让 hls 去取新分片，逐帧提交会把服务端
 * 的转封装压满。
 */
export function useVideoMaskGesture(options: VideoMaskGestureOptions) {
	let session: TouchSession | null = null;

	function handleWheel(event: WheelEvent) {
		if (isExcludedEvent(event) || event.deltaY === 0) {
			return;
		}
		event.preventDefault();
		// 滚轮没有左右半屏之分，仍然只调音量（鼠标环境本来就没有亮度能力）
		options.onVerticalStep('right', event.deltaY < 0 ? 1 : -1, 1);
	}

	function handleTouchStart(event: TouchEvent) {
		if (isExcludedEvent(event) || event.touches.length !== 1) {
			resetTouch();
			return;
		}
		const touch = event.touches.item(0);
		if (!touch) {
			return;
		}
		const width = toValue(options.container)?.clientWidth ?? 0;
		session = {
			identifier: touch.identifier,
			startX: touch.clientX,
			startY: touch.clientY,
			currentX: touch.clientX,
			currentY: touch.clientY,
			axis: null,
			startTime: options.getCurrentTime(),
			width,
			side: touch.clientX < width / 2 ? 'left' : 'right',
			verticalSteps: 0,
			seekStarted: false,
		};
	}

	function handleTouchMove(event: TouchEvent) {
		if (!session) {
			return;
		}
		const touch = findTouch(event.touches, session.identifier);
		if (!touch) {
			resetTouch();
			return;
		}
		session.currentX = touch.clientX;
		session.currentY = touch.clientY;
		if (!session.axis) {
			session.axis = resolveGestureAxis(session.currentX - session.startX, session.currentY - session.startY);
			if (!session.axis) {
				return;
			}
		}
		event.preventDefault();
		if (session.axis !== 'seek') {
			applyVerticalDelta(session);
			return;
		}
		if (!session.seekStarted) {
			session.seekStarted = true;
			options.onSeekStart();
		}
		const target = getTarget(session);
		options.onSeekPreview({ target, delta: target - session.startTime });
	}

	function handleTouchEnd(event: TouchEvent) {
		if (!session) {
			return;
		}
		const touch = findTouch(event.changedTouches, session.identifier);
		if (touch) {
			session.currentX = touch.clientX;
			session.currentY = touch.clientY;
		}
		const ended = session;
		// 先把会话清掉：回调里可能触发重渲染，不能让下一次 move 复用旧状态
		session = null;
		if (!ended.axis) {
			// 未锁定方向即视为点击，交给 click 处理
			return;
		}
		event.preventDefault();
		if (ended.axis === 'seek') {
			options.onSeekCommit(getTarget(ended));
			options.onSeekPreview(null);
			options.onSeekEnd();
			return;
		}
		// 音量在 move 里已经按格结算过，这里不再补一次，否则抬手会多走一格
	}

	function resetTouch() {
		if (session?.axis === 'seek') {
			options.onSeekPreview(null);
			options.onSeekEnd();
		}
		session = null;
	}

	/**
	 * 纵向手势按格结算（左亮度 / 右音量）。
	 *
	 * 只在**跨过**一整格时回调一次，指针在一个格子内来回抖动不会重复加减；
	 * 一次 move 跨过多格时按实际格数走，快速上滑能一次加上好几档。
	 */
	function applyVerticalDelta(current: TouchSession) {
		const steps = resolveVolumeSteps(current.startY - current.currentY);
		const delta = steps - current.verticalSteps;
		if (delta === 0) {
			return;
		}
		current.verticalSteps = steps;
		options.onVerticalStep(current.side, delta > 0 ? 1 : -1, Math.abs(delta));
	}

	function getTarget(current: TouchSession) {
		return resolveSeekTarget(
			current.startTime,
			current.currentX - current.startX,
			current.width,
			options.getDuration(),
		);
	}

	function isExcludedEvent(event: Event) {
		const excludedTarget = toValue(options.excludedTarget);
		return event.target instanceof Node && Boolean(excludedTarget?.contains(event.target));
	}

	onScopeDispose(resetTouch);

	return {
		handleWheel,
		handleTouchStart,
		handleTouchMove,
		handleTouchEnd,
		resetTouch,
	};
}

function findTouch(touches: TouchList, identifier: number) {
	for (let index = 0; index < touches.length; index += 1) {
		const touch = touches.item(index);
		if (touch?.identifier === identifier) {
			return touch;
		}
	}
	return null;
}
