import { useVueStatusRef } from 'status-ref/vue';
import { isUndefined } from '@wang-yige/utils';
import { onScopeDispose, ref, toValue, watch, type MaybeRefOrGetter } from 'vue';
import type { PlayerPreviewGetter } from '@/player/commands';

type TimelinePreviewOptions = {
	getPreviewImage: () => PlayerPreviewGetter | undefined;
	source: MaybeRefOrGetter<unknown>;
	enabled: MaybeRefOrGetter<boolean>;
	/** 悬停时的请求延迟 */
	debounce?: number;
	/**
	 * 拖动进度条时的请求延迟。
	 *
	 * 拖动过程中每一帧都会把时间喂进来，250ms 的悬停延迟意味着「慢拖」时几乎每停一下
	 * 就取一张图，服务端要为此不停转封装。拖动用更长的延迟：手指停住不动才取一张，
	 * 移动过程中只更新时间文字。
	 */
	dragDebounce?: number;
	/** 是否正在拖动；与 hover 共用同一个入口，靠它选延迟 */
	getDragging?: () => boolean;
};

export function useTimelinePreview(options: TimelinePreviewOptions) {
	const previewSrc = ref<string>();
	const status = useVueStatusRef('previewLoading');
	let previewRange: { startTime: number; endTime: number } | undefined;
	let latestHoverTime: number | undefined;
	let queuedPreviewTime: number | undefined;
	let isRequestRunning = false;
	let sourceVersion = 0;
	let scheduledTimer: ReturnType<typeof setTimeout> | null = null;

	/** 按当前手势状态选延迟；手一停就取，动的时候不打断已经在计时的那张 */
	function scheduleRequest(time: number) {
		cancelScheduled();
		const dragging = options.getDragging?.() ?? false;
		const delay = dragging ? (options.dragDebounce ?? 400) : (options.debounce ?? 250);
		scheduledTimer = setTimeout(() => {
			scheduledTimer = null;
			queueRequest(time);
		}, delay);
	}

	function cancelScheduled() {
		if (scheduledTimer !== null) {
			clearTimeout(scheduledTimer);
			scheduledTimer = null;
		}
	}

	watch(
		() => [toValue(options.source), toValue(options.enabled)],
		() => reset(),
		{ flush: 'sync' },
	);
	onScopeDispose(reset);

	function handleHoverTime(time: number) {
		if (!toValue(options.enabled) || !Number.isFinite(time) || time < 0) {
			return;
		}
		latestHoverTime = time;
		if (!isRequestRunning && isTimeInPreviewRange(time)) {
			queuedPreviewTime = void 0;
			cancelScheduled();
			status.offPreviewLoading();
			return;
		}
		status.onPreviewLoading();
		scheduleRequest(time);
	}

	function handleHoverEnd() {
		cancelScheduled();
		queuedPreviewTime = void 0;
		latestHoverTime = void 0;
		status.offPreviewLoading();
	}

	function queueRequest(time: number) {
		queuedPreviewTime = time;
		void flushRequest();
	}

	async function flushRequest() {
		if (isRequestRunning) {
			return;
		}
		isRequestRunning = true;
		try {
			while (!isUndefined(queuedPreviewTime)) {
				const time = queuedPreviewTime;
				const requestSourceVersion = sourceVersion;
				queuedPreviewTime = void 0;
				try {
					const getPreviewImage = options.getPreviewImage();
					if (!getPreviewImage) {
						throw new Error('播放器未就绪');
					}
					const preview = await getPreviewImage(time);
					if (requestSourceVersion !== sourceVersion) {
						continue;
					}
					previewRange = {
						startTime: preview.previewStartTime,
						endTime: preview.previewEndTime,
					};
					previewSrc.value = preview.src;
					if (!isUndefined(latestHoverTime) && isTimeInPreviewRange(latestHoverTime)) {
						queuedPreviewTime = void 0;
					}
					// 只要没有排队的下一张就收掉加载态：请求回来后如果时间已经滑出这一格，
					// 旧实现会一直留着 `previewLoading`，界面上就是转不完的圈。
					if (isUndefined(queuedPreviewTime)) {
						status.offPreviewLoading();
					}
				} catch {
					if (requestSourceVersion === sourceVersion && isUndefined(queuedPreviewTime)) {
						previewRange = void 0;
						previewSrc.value = void 0;
						status.offPreviewLoading();
					}
				}
			}
		} finally {
			isRequestRunning = false;
			if (!isUndefined(queuedPreviewTime)) {
				void flushRequest();
			}
		}
	}

	function isTimeInPreviewRange(time: number) {
		return Boolean(previewRange && time >= previewRange.startTime && time < previewRange.endTime);
	}

	function reset() {
		sourceVersion++;
		cancelScheduled();
		queuedPreviewTime = void 0;
		latestHoverTime = void 0;
		previewRange = void 0;
		previewSrc.value = void 0;
		status.offPreviewLoading();
	}

	return {
		previewSrc,
		status,
		handleHoverTime,
		handleHoverEnd,
		reset,
	};
}
