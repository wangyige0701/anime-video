import { isHlsSupported } from '@/utils/hls-support';

export interface PlayerCapabilities {
	/** 当前环境能否使用 hls.js（MSE）播放 */
	hls: boolean;
	/** 浏览器能否原生播放 HLS（Safari / WebView） */
	nativeHls: boolean;
}

interface CanPlayTypeTarget {
	canPlayType(type: string): string;
}

/**
 * 判断目标 video 是否原生支持 HLS。
 *
 * 单独接收目标对象而不是在内部创建 video，方便单测替换；
 * 真实环境由 `readPlayerCapabilities()` 负责创建临时元素。
 */
export function supportsNativeHls(target: CanPlayTypeTarget | null | undefined): boolean {
	return Boolean(target?.canPlayType('application/vnd.apple.mpegurl'));
}

/**
 * 读取播放能力。
 *
 * 只在 store 初始化时调用一次。临时 video 元素不挂载到 DOM，
 * 用完立即移除；非浏览器环境（测试、预渲染）直接返回不支持，不抛错。
 */
export function readPlayerCapabilities(): PlayerCapabilities {
	const hls = isHlsSupported();
	if (typeof document === 'undefined') {
		return { hls, nativeHls: false };
	}
	try {
		const video = document.createElement('video');
		const nativeHls = supportsNativeHls(video);
		video.remove();
		return { hls, nativeHls };
	} catch {
		return { hls, nativeHls: false };
	}
}
