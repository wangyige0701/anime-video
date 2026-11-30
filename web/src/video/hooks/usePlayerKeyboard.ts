import { usePlayerStore } from '@/stores/player';
import { KeyboardAction, useKeyboardAction } from '@/keyboard/action';
import { usePlayerCommands } from '@/player/commands';

const VOLUME_STEP = 10;
const SEEK_STEP = 5;

interface PlayerKeyboardOptions {
	volumeUp(step?: number): void;
	volumeDown(step?: number): void;
	close(): void;
}

/**
 * 播放器快捷键的唯一注册点。
 *
 * 动作只映射到命令层，组件不再各自注册，`VideoCore` 仍是唯一的全局 keydown
 * 入口。`bindingMap` 每个动作只保留一个处理函数，集中注册可以避免多组件竞争。
 */
export function usePlayerKeyboard(options: PlayerKeyboardOptions) {
	const store = usePlayerStore();
	const commands = usePlayerCommands();

	useKeyboardAction(KeyboardAction.PlayPause, commands.togglePlay);
	useKeyboardAction(KeyboardAction.BackToStart, commands.backToStart);
	useKeyboardAction(KeyboardAction.SeekForward, () => commands.seekBy(SEEK_STEP));
	useKeyboardAction(KeyboardAction.SeekBackward, () => commands.seekBy(-SEEK_STEP));
	useKeyboardAction(KeyboardAction.Prev, () => void commands.prev());
	useKeyboardAction(KeyboardAction.Next, () => void commands.next());
	useKeyboardAction(KeyboardAction.VolumeUp, () => options.volumeUp(VOLUME_STEP));
	useKeyboardAction(KeyboardAction.VolumeDown, () => options.volumeDown(VOLUME_STEP));
	useKeyboardAction(KeyboardAction.TogglePlaybackRate, () => store.togglePlaybackRate());
	useKeyboardAction(KeyboardAction.ToggleAutoPlay, () => store.setIsAutoPlay(!store.isAutoPlay));
	useKeyboardAction(KeyboardAction.Shot, () => void commands.shot());
	useKeyboardAction(KeyboardAction.ToggleFullscreen, () => void commands.toggleFullscreen());
	useKeyboardAction(KeyboardAction.ExitFullscreen, () => void commands.exitFullscreen());
	useKeyboardAction(KeyboardAction.Close, options.close);
}
