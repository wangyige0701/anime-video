import { ref } from 'vue';

const CONTROLLER_HIDE_DELAY = 2000;

/**
 * 播放器实例内的 UI 状态。
 *
 * 控制器显隐、音量拖拽和全屏标记只影响当前播放器，不跨页面复用；
 * 真正的全屏状态由 `VideoController` 监听 `fullscreenchange` 回写。
 */
export function createPlayerUi() {
	const isControllerActive = ref(false);
	const isVolumeDragging = ref(false);
	const isFullScreen = ref(false);
	/**
	 * 遮罩上横向滑动时的目标时间。
	 *
	 * 手势拖动**不写** `currentTime`：那会让 `<video>` 每帧 seek，服务端跟着生成
	 * 无关分片。这里只给进度条一个预览位置，松手才真正跳转。
	 */
	const seekPreviewTime = ref<number | null>(null);
	let controllerActiveTimeout: number | null = null;

	function triggerControllerActive(delay = CONTROLLER_HIDE_DELAY) {
		isControllerActive.value = true;
		triggerControllerInactive(false, delay);
	}

	function triggerControllerInactive(immediate = false, delay = CONTROLLER_HIDE_DELAY) {
		if (controllerActiveTimeout !== null) {
			clearTimeout(controllerActiveTimeout);
			controllerActiveTimeout = null;
		}
		if (immediate) {
			isControllerActive.value = false;
			return;
		}
		controllerActiveTimeout = setTimeout(() => {
			controllerActiveTimeout = null;
			isControllerActive.value = false;
		}, delay);
	}

	function clearControllerActiveTimeout(active = true) {
		if (controllerActiveTimeout !== null) {
			clearTimeout(controllerActiveTimeout);
			controllerActiveTimeout = null;
		}
		isControllerActive.value = active;
	}

	function setIsVolumeDragging(dragging: boolean) {
		isVolumeDragging.value = dragging;
	}

	function setIsFullScreen(fullScreen: boolean) {
		isFullScreen.value = fullScreen;
	}

	function setSeekPreviewTime(time: number | null) {
		seekPreviewTime.value = time;
	}

	/** 关闭播放器时只收起控制器，不清除拖拽/全屏标记（与原有 reset 语义一致） */
	function reset() {
		clearControllerActiveTimeout(false);
		seekPreviewTime.value = null;
	}

	return {
		isControllerActive,
		isVolumeDragging,
		isFullScreen,
		seekPreviewTime,
		triggerControllerActive,
		triggerControllerInactive,
		clearControllerActiveTimeout,
		setIsVolumeDragging,
		setIsFullScreen,
		setSeekPreviewTime,
		reset,
	};
}
