import { isFunction } from '@wang-yige/utils';
import { getKeyboardAction, type KeyboardAction } from './action';
import { KeyboardConfig } from './config';
import type { KeyboardInfo } from './types';

/** 同一物理按键可以有多条绑定（如 `Esc` 退出全屏、`Ctrl+Esc` 关闭），按修饰键区分 */
const keys = new Map<string, Array<{ action: KeyboardAction; info: KeyboardInfo }>>();

KeyboardConfig.forEach((item) => {
	item.keys.forEach((key) => {
		const bindings = keys.get(key.key) ?? [];
		bindings.push({ action: item.action, info: key });
		keys.set(key.key, bindings);
	});
});

/**
 * 触发键盘事件
 */
export function triggerKeyboardEvent(e: KeyboardEvent) {
	const bindings = keys.get(e.code);
	if (!bindings) {
		return;
	}
	const matched = bindings.find(({ info }) => matchModifiers(info, e));
	if (!matched) {
		return;
	}
	// 长按会持续派发 keydown：播放/全屏这类开关只在首次按下生效，快进快退保留重复
	if (e.repeat && !matched.info.repeat) {
		return;
	}
	const fn = getKeyboardAction(matched.action);
	if (!isFunction(fn)) {
		return;
	}
	e.stopPropagation();
	e.preventDefault();
	fn();
}

/** 修饰键必须完全一致：`Esc` 不吞掉 `Ctrl+Esc`，反之亦然 */
function matchModifiers(info: KeyboardInfo, e: KeyboardEvent) {
	const { alt = false, ctrl = false, shift = false, meta = false } = info;
	return alt === e.altKey && ctrl === e.ctrlKey && shift === e.shiftKey && meta === e.metaKey;
}
