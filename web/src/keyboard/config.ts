import type { KeyboardInfo } from './types';
import { KeyboardAction } from './action';

/**
 * 播放器快捷键的物理按键映射。
 *
 * 只声明 `KeyboardEvent.code`，语义动作与处理函数分别在 `action.ts` 和各组件注册；
 * 新增动作必须先在这里给出按键，否则 tooltip 拿不到文案、按键也不会触发。
 */
export const KeyboardConfig: Array<{
	action: KeyboardAction;
	keys: KeyboardInfo[];
}> = [
	{
		action: KeyboardAction.PlayPause,
		keys: [{ key: 'Space' }],
	},
	{
		action: KeyboardAction.Prev,
		keys: [{ key: 'BracketLeft' }],
	},
	{
		action: KeyboardAction.Next,
		keys: [{ key: 'BracketRight' }],
	},
	{
		action: KeyboardAction.BackToStart,
		keys: [{ key: 'Home' }],
	},
	{
		action: KeyboardAction.SeekForward,
		keys: [{ key: 'ArrowRight', repeat: true }],
	},
	{
		action: KeyboardAction.SeekBackward,
		keys: [{ key: 'ArrowLeft', repeat: true }],
	},
	{
		action: KeyboardAction.VolumeUp,
		keys: [{ key: 'ArrowUp', repeat: true }],
	},
	{
		action: KeyboardAction.VolumeDown,
		keys: [{ key: 'ArrowDown', repeat: true }],
	},
	{
		action: KeyboardAction.ToggleAutoPlay,
		keys: [{ key: 'KeyA' }],
	},
	{
		action: KeyboardAction.TogglePlaybackRate,
		keys: [{ key: 'KeyR' }],
	},
	{
		action: KeyboardAction.Shot,
		keys: [{ key: 'KeyS' }],
	},
	{
		action: KeyboardAction.ToggleFullscreen,
		keys: [{ key: 'KeyF' }],
	},
	{
		action: KeyboardAction.Close,
		keys: [{ key: 'Escape', ctrl: true }],
	},
	{
		// 只退出全屏，不进入：Esc 不能复用 ToggleFullscreen，否则非全屏时按 Esc 会进全屏
		action: KeyboardAction.ExitFullscreen,
		keys: [{ key: 'Escape' }],
	},
];
