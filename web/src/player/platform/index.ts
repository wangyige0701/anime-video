/**
 * 播放器平台层唯一入口。
 *
 * 播放器组件与命令层不直接访问 `document` / `navigator`，所有浏览器 API 从这里
 * 出：全屏、剪贴板、页面生命周期（可见性与屏幕常亮）。Electron / 安卓 WebView
 * 接入时只需按领域替换实现，调用方不动。
 */

import { playerBrightness } from './brightness';
import { playerClipboard } from './clipboard';
import { playerFullscreen } from './fullscreen';
import { playerLifecycle } from './lifecycle';

export const playerPlatform = {
	/** 全屏：标准 API + WebKit 前缀回退 */
	fullscreen: playerFullscreen,
	/** 剪贴板：截图写入 */
	clipboard: playerClipboard,
	/** 页面生命周期：后台暂停与屏幕常亮 */
	lifecycle: playerLifecycle,
	/** 屏幕亮度：仅原生壳可用，浏览器里调用方会退回音量 */
	brightness: playerBrightness,
};
