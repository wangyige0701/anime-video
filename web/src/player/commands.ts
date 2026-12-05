import type { PlaylistEntry } from './playlist';
import { computed, shallowRef } from 'vue';
import { usePlayerStore } from '@/stores/player';
import { canMoveBy, findPlaylistIndex, getRelativeEntry } from './playlist';
import { playerPlatform } from './platform';

/** 预览图只描述时间轴需要的字段，避免 `player/` 依赖 hls 实现 */
export interface PlayerPreview {
	src: string;
	previewStartTime: number;
	previewEndTime: number;
}

export type PlayerPreviewGetter = (time: number) => Promise<PlayerPreview>;

/**
 * 媒体层（`VideoPlayer`）注册的能力。
 *
 * 截图与预览图必须由持有 `<video>`/hls.js 的组件实现，但调用方不应持有它的
 * ref：注册到命令层后，控制器、键盘和 `VideoCore` 只依赖命令。
 */
export interface PlayerDriver {
	shot(): void | Promise<void>;
	getPreviewImage?: PlayerPreviewGetter;
}

const playlist = shallowRef<readonly PlaylistEntry[]>([]);
let driver: PlayerDriver | null = null;
let fullscreenTarget: HTMLElement | null = null;

/** 详情页 provide 的扁平播放列表变化时由 `VideoCore` 绑定；传 null 表示卸载 */
export function bindPlaylist(entries: readonly PlaylistEntry[] | null) {
	playlist.value = entries ?? [];
}

export function registerPlayerDriver(next: PlayerDriver | null) {
	driver = next;
}

export function getPlayerDriver() {
	return driver;
}

/** 全屏目标由 `VideoCore` 的根节点提供，播放器只在其挂载期间存在 */
export function setFullscreenTarget(target: HTMLElement | null) {
	fullscreenTarget = target;
}

/**
 * 播放器命令层。
 *
 * 组件只调用命令：不互相持有 ref、不自行计算换集索引、不直接碰平台 API。
 * 播放列表与媒体能力通过模块级注册表注入，因此命令本身不依赖组件树。
 * 派生值在调用方的作用域内创建，随组件卸载一起释放。
 */
export function usePlayerCommands() {
	const store = usePlayerStore();

	/** 当前集在播放列表中的下标；按钮禁用态、换集与自动连播共用这份判断 */
	const currentIndex = computed(() => findPlaylistIndex(playlist.value, store.seasonId, store.episodeId));
	const canPrev = computed(() => canMoveBy(playlist.value, currentIndex.value, -1));
	const canNext = computed(() => canMoveBy(playlist.value, currentIndex.value, 1));

	/**
	 * 切换到指定条目。
	 *
	 * 与当前集相同时直接返回，避免重复点击重新加载；`setVideo()` 完成后再
	 * `play()`，保证进度恢复之后才出声。
	 */
	async function switchEpisode(entry: PlaylistEntry) {
		if (store.seasonId === entry.seasonId && store.episodeId === entry.episodeId) {
			return;
		}
		await store.setVideo({
			seriesId: entry.seriesId,
			seriesTitle: entry.seriesTitle,
			seasonId: entry.seasonId,
			seasonTitle: entry.seasonTitle,
			episodeId: entry.episodeId,
			episodeTitle: entry.episodeTitle,
			episodeKind: entry.episodeKind,
			videoPath: entry.videoPath,
		});
		// 等待期间播放器可能已被关闭，身份被重置时不要再恢复播放
		if (store.episodeId === entry.episodeId) {
			store.play();
		}
	}

	async function prev() {
		const target = getRelativeEntry(playlist.value, currentIndex.value, -1);
		if (target) {
			await switchEpisode(target);
		}
	}

	async function next() {
		const target = getRelativeEntry(playlist.value, currentIndex.value, 1);
		if (target) {
			await switchEpisode(target);
		}
	}

	/**
	 * 播放结束后的自动连播。
	 *
	 * 返回是否真的切到了下一集，调用方据此决定要不要退出全屏；关闭连播或已是
	 * 最后一集时返回 false，不改变当前状态。
	 */
	function autoNext() {
		if (!store.isAutoPlay || !canNext.value) {
			return false;
		}
		void next();
		return true;
	}

	function togglePlay() {
		store.togglePlay();
	}

	/**
	 * 相对当前时间跳转。
	 *
	 * **不改变播放状态**：暂停时只移动进度，不会顺手起播。分片是服务端按请求生成的，
	 * 暂停下自动起播会持续拉流并触发无关的转封装；播放中跳转则由 `<video>` 自己续播，
	 * 也不需要再调一次 `play()`。
	 */
	function seekBy(seconds: number) {
		const target = store.currentTime + seconds;
		const duration = store.duration;
		const upper = Number.isFinite(duration) && duration > 0 ? duration : Number.POSITIVE_INFINITY;
		store.seek(Math.min(Math.max(target, 0), upper));
	}

	/** 回到开头，同样不改变播放状态 */
	function backToStart() {
		store.seek(0);
	}

	function shot() {
		return driver?.shot();
	}

	function toggleFullscreen() {
		return playerPlatform.fullscreen.toggle(fullscreenTarget);
	}

	/** 只退出全屏；非全屏时不做任何事，避免共享 ToggleFullscreen 误进入全屏 */
	function exitFullscreen() {
		if (!playerPlatform.fullscreen.isActive()) {
			return;
		}
		return playerPlatform.fullscreen.exit();
	}

	return {
		currentIndex,
		canPrev,
		canNext,
		switchEpisode,
		prev,
		next,
		autoNext,
		togglePlay,
		seekBy,
		backToStart,
		shot,
		toggleFullscreen,
		exitFullscreen,
	};
}
