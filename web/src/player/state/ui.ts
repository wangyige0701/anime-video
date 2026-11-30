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
	let controllerActiveTimeout: number | null = null;

	function triggerControllerActive() {
		isControllerActive.value = true;
		triggerControllerInactive();
	}

	function triggerControllerInactive(immediate = false) {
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
		}, CONTROLLER_HIDE_DELAY);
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

	/** 关闭播放器时只收起控制器，不清除拖拽/全屏标记（与原有 reset 语义一致） */
	function reset() {
		clearControllerActiveTimeout(false);
	}

	return {
		isControllerActive,
		isVolumeDragging,
		isFullScreen,
		triggerControllerActive,
		triggerControllerInactive,
		clearControllerActiveTimeout,
		setIsVolumeDragging,
		setIsFullScreen,
		reset,
	};
}
