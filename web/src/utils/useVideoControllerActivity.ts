import { usePlayerStore } from '@/stores/player';
import { useEventListener } from '@vueuse/core';
import type { MaybeRefOrGetter } from 'vue';
import { onScopeDispose, toValue } from 'vue';

type ElementTarget = MaybeRefOrGetter<HTMLElement | null | undefined>;

interface VideoControllerActivityOptions {
	container: ElementTarget;
	controller: ElementTarget;
	persistentTargets?: ElementTarget[];
	/**
	 * 触屏设备。
	 *
	 * 触屏上不订阅 mouseenter / mousemove / mouseleave：一次触摸会派发模拟的 mouse 事件，
	 * 控制栏在 click 之前就被激活了，于是「点一下唤出」变成「点一下收起」。触屏的显隐
	 * 交给点击与拖动，鼠标的悬停逻辑保持原样。
	 */
	touch?: boolean;
	activate: () => void;
	hold: () => void;
	deactivate: (immediate?: boolean) => void;
}

export function useVideoControllerActivity(options: VideoControllerActivityOptions) {
	const playerStore = usePlayerStore();
	let draggingTarget: 'volume' | 'timeline' | null = null;

	function holdWhileDragging() {
		if (!draggingTarget) {
			return false;
		}
		options.hold();
		return true;
	}

	function activateTemporarily() {
		if (holdWhileDragging()) {
			return;
		}
		options.activate();
	}

	function handleContainerEnter() {
		activateTemporarily();
	}

	function handleContainerMove(event: MouseEvent) {
		if (isInsidePersistentTarget(event.target)) {
			options.hold();
			return;
		}
		activateTemporarily();
	}

	function handleContainerLeave() {
		if (holdWhileDragging()) {
			return;
		}
		options.deactivate(true);
	}

	function handlePersistentTargetLeave(event: MouseEvent) {
		if (holdWhileDragging()) {
			return;
		}
		if (containsNode(toValue(options.container), event.relatedTarget)) {
			options.activate();
			return;
		}
		options.deactivate(true);
	}

	function handlePointerDown(event: PointerEvent) {
		if (!(event.target instanceof Element)) {
			return;
		}
		// 整条时间轴都算「正在操作进度」：滑块只有 24×12，手指按不准；
		// 而按下轨道后工具栏一旦消失，拖动就变成了盲操
		const slider = event.target.closest('[data-volume-slider], [data-timeline-slider], [data-timeline]');
		if (!slider) {
			return;
		}
		draggingTarget = slider.hasAttribute('data-volume-slider') ? 'volume' : 'timeline';
		if (draggingTarget === 'volume') {
			playerStore.setIsVolumeDragging(true);
		}
		options.hold();
	}

	function handlePointerUp(event: PointerEvent) {
		if (!draggingTarget) {
			return;
		}
		clearDraggingTarget();
		if (!containsPoint(toValue(options.container), event.clientX, event.clientY)) {
			options.deactivate(true);
			return;
		}
		if (isPointInsidePersistentTarget(event.clientX, event.clientY)) {
			options.hold();
			return;
		}
		options.activate();
	}

	function cancelDrag() {
		if (!draggingTarget) {
			return;
		}
		clearDraggingTarget();
		options.deactivate(true);
	}

	function clearDraggingTarget() {
		if (draggingTarget === 'volume') {
			playerStore.setIsVolumeDragging(false);
		}
		draggingTarget = null;
	}

	function isInsidePersistentTarget(target: EventTarget | null) {
		return [options.controller, ...(options.persistentTargets ?? [])].some((element) =>
			containsNode(toValue(element), target),
		);
	}

	function isPointInsidePersistentTarget(clientX: number, clientY: number) {
		return [options.controller, ...(options.persistentTargets ?? [])].some((element) =>
			containsPoint(toValue(element), clientX, clientY),
		);
	}

	if (!options.touch) {
		useEventListener(options.container, 'mouseenter', handleContainerEnter);
		useEventListener(options.container, 'mousemove', handleContainerMove);
		useEventListener(options.container, 'mouseleave', handleContainerLeave);
		useEventListener(options.controller, 'mouseenter', options.hold);
		useEventListener(options.controller, 'mousemove', options.hold);
		useEventListener(options.controller, 'mouseleave', handlePersistentTargetLeave);
		for (const target of options.persistentTargets ?? []) {
			useEventListener(target, 'mouseenter', options.hold);
			useEventListener(target, 'mousemove', options.hold);
			useEventListener(target, 'mouseleave', handlePersistentTargetLeave);
		}
	} else {
		// 触屏没有 hover，点按钮不会续命：每点一次都把隐藏计时重新拉起，
		// 否则「点开面板 → 选功能」的过程中面板会自己消失。
		// 必须用捕获阶段：控制栏里的按钮普遍带 `@click.stop`，冒泡到不了容器。
		useEventListener(options.controller, 'click', options.activate, { capture: true });
	}
	useEventListener(options.container, 'pointerdown', handlePointerDown, { capture: true });
	useEventListener(window, 'pointerup', handlePointerUp);
	useEventListener(window, 'pointercancel', cancelDrag);
	useEventListener(window, 'blur', cancelDrag);

	onScopeDispose(() => {
		clearDraggingTarget();
		options.deactivate(true);
	});
}

function containsNode(element: HTMLElement | null | undefined, target: EventTarget | null) {
	return target instanceof Node && Boolean(element?.contains(target));
}

function containsPoint(element: HTMLElement | null | undefined, clientX: number, clientY: number) {
	if (!element) {
		return false;
	}
	const rect = element.getBoundingClientRect();
	return clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom;
}
