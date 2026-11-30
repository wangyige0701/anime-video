import Hls, { type ErrorData } from 'hls.js';
import { getMasterM3u8Url } from '~shared/server-route-config';
import { takeVideoShotToClipboard } from '@/utils/videoShot';
import { createSourceTracker } from './source';

/** 传输层识别出的字幕轨道；`isDefault` 用于首次播放时自动选中 */
export interface MediaSubtitleTrack {
	id: number;
	name: string;
	isDefault: boolean;
}

export interface MediaTransportCallbacks {
	/** 致命错误，组件负责提示与状态复位 */
	onError(message: string): void;
	/** 当前源是否带 I-frame 预览图轨道 */
	onPreviewAvailable(available: boolean): void;
	/** 字幕轨道列表变化（hls 路径） */
	onSubtitleTracks?(tracks: MediaSubtitleTrack[]): void;
	/** 缓冲区间变化，组件据此重新读取 `buffered` */
	onBufferChanged?(): void;
}

export interface MediaTransportOptions {
	/** 是否使用 hls.js 路径 */
	hls: boolean;
	/** 是否使用原生 HLS 路径（Safari / WebView） */
	nativeHls: boolean;
}

/**
 * 把播放地址变成可播放的媒体源。
 *
 * 只负责「URL → 媒体源」以及 hls 实例的生命周期：切源、字幕轨道、截图、预览图句柄。
 * `<video>` 元素与 store 的同步仍由 `VideoPlayer` 负责，因此接入原生播放器时，
 * 替换本接口即可，不需要改动组件与命令层。
 */
export interface MediaTransport {
	/** 切源开始时调用：立刻让上一源的在途回调失效，不等新源就绪 */
	invalidate(): void;
	/** 切换播放地址；地址无法解析时返回 false，空地址请用 `clear()` */
	load(path: string): boolean;
	/** 停止当前源并清空 video 的 src */
	clear(): void;
	/** 应用字幕选择；`useable` 为 false 时关闭字幕 */
	applySubtitleTrack(trackId: number, useable: boolean): void;
	/** 原生 HLS 路径读取 `<video>` 自带字幕轨道 */
	readNativeSubtitleTracks(): MediaSubtitleTrack[];
	/** 截图到剪贴板，失败时抛出，由组件决定提示文案 */
	shot(): Promise<void>;
	/** hls 实例，仅供预览图播放器使用 */
	getHls(): Hls | null;
	destroy(): void;
}

/**
 * 创建 HTML5 媒体传输层。
 *
 * 两种能力都不支持时返回 null，由组件提示不支持；`destroy()` 会释放 hls 实例，
 * 调用方必须在组件卸载时执行。
 */
export function createMediaTransport(
	video: HTMLVideoElement,
	options: MediaTransportOptions,
	callbacks: MediaTransportCallbacks,
): MediaTransport | null {
	if (!options.hls && !options.nativeHls) {
		return null;
	}

	let hls: Hls | null = null;
	const source = createSourceTracker();
	const useHls = options.hls;

	if (useHls) {
		hls = new Hls({
			maxBufferLength: 30, // 最多缓存 30 秒
			maxMaxBufferLength: 100, // 最大允许缓存
			maxBufferSize: 1024 * 1024 * 60, // 10MB 最大缓存大小
			lowLatencyMode: false,
			enableWebVTT: true,
			iframeCacheLimit: 10 * 1024 * 1024,
			// 分片走独立端口，配对 token 是同站 cookie；不显式允许凭证就带不上，
			// 局域网设备播放会被判成「未配对」
			xhrSetup: (xhr) => {
				xhr.withCredentials = true;
			},
		});
		hls.attachMedia(video);
		hls.on(Hls.Events.FRAG_BUFFERED, () => callbacks.onBufferChanged?.());
		hls.on(Hls.Events.BUFFER_FLUSHED, () => callbacks.onBufferChanged?.());
		hls.on(Hls.Events.ERROR, (_event, data) => {
			if (!source.isCurrent((data as ErrorData).url)) {
				return;
			}
			if (data.fatal) {
				callbacks.onError(data.details || '视频播放错误');
			}
		});
		hls.on(Hls.Events.MANIFEST_LOADED, (_, data) => {
			if (!source.isCurrent(data.url)) {
				return;
			}
			callbacks.onPreviewAvailable(data.iframeVariants.some((variant) => Boolean(variant.imageCodec)));
		});
		hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, (_, data) => {
			if (!source.isCurrent()) {
				return;
			}
			callbacks.onSubtitleTracks?.(
				data.subtitleTracks.map((track) => ({
					id: track.id,
					name: track.name || track.lang || '',
					isDefault: Boolean(track.default),
				})),
			);
		});
	}

	function invalidate() {
		source.next();
	}

	function load(path: string) {
		const version = source.next();
		const src = getMasterM3u8Url(path);
		if (!src) {
			source.clear();
			return false;
		}
		source.activate(version, src);
		if (hls) {
			hls.loadSource(src);
		} else {
			video.src = src;
			video.load();
		}
		return true;
	}

	function clear() {
		source.clear();
		video.pause();
		hls?.stopLoad();
		video.removeAttribute('src');
		video.load();
	}

	function applySubtitleTrack(trackId: number, useable: boolean) {
		if (hls) {
			hls.subtitleTrack = useable ? trackId : -1;
			return;
		}
		for (const track of video.textTracks) {
			track.mode = useable && track.id === String(trackId) ? 'showing' : 'disabled';
		}
	}

	function readNativeSubtitleTracks(): MediaSubtitleTrack[] {
		return [...video.textTracks].map((track) => ({
			id: Number(track.id) || 0,
			name: track.label || track.language || '',
			isDefault: false,
		}));
	}

	function shot() {
		return takeVideoShotToClipboard(video);
	}

	function destroy() {
		source.clear();
		hls?.destroy();
		hls = null;
	}

	return {
		invalidate,
		load,
		clear,
		applySubtitleTrack,
		readNativeSubtitleTracks,
		shot,
		getHls: () => hls,
		destroy,
	};
}
