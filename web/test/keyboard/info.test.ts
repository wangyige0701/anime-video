import { describe, expect, it } from 'vitest';
import { KeyboardAction } from '../../src/keyboard/action';
import { getKeyboardActionText, getKeyboardKeyText } from '../../src/keyboard/info';

describe('getKeyboardKeyText', () => {
	it('formats physical keyboard codes with the default template', () => {
		// 默认模板为 ' ($key)'，前导空格用于和「播放」「截图」等文案拼接时保持间隔。
		expect(getKeyboardKeyText('Space')).toBe(' (Space)');
		expect(getKeyboardKeyText('KeyS')).toBe(' (S)');
		expect(getKeyboardKeyText('NumpadAdd')).toBe(' (Num +)');
	});

	it('accepts KeyboardEvent.key values and preserves unknown keys', () => {
		expect(getKeyboardKeyText(' ')).toBe(' (Space)');
		expect(getKeyboardKeyText('ArrowUp')).toBe(' (Up)');
		expect(getKeyboardKeyText('Unidentified')).toBe(' (Unidentified)');
	});

	it('joins multiple keys with the default separator', () => {
		expect(getKeyboardKeyText(['ControlLeft', 'KeyS'])).toBe(' (Ctrl/S)');
	});

	it('replaces every key placeholder in a custom template', () => {
		expect(getKeyboardKeyText('ControlLeft', '$key + $key')).toBe('Ctrl + Ctrl');
		expect(getKeyboardKeyText('KeyF', '快捷键：[$key]')).toBe('快捷键：[F]');
	});
});

describe('getKeyboardActionText', () => {
	it('每个已定义动作都有物理按键，tooltip 不会出现空括号', () => {
		for (const action of Object.values(KeyboardAction)) {
			expect(getKeyboardActionText(action)).not.toBe('');
		}
	});

	it('按动作返回对应按键文案', () => {
		expect(getKeyboardActionText(KeyboardAction.Prev)).toBe(' ([)');
		expect(getKeyboardActionText(KeyboardAction.Next)).toBe(' (])');
		expect(getKeyboardActionText(KeyboardAction.BackToStart)).toBe(' (Home)');
		expect(getKeyboardActionText(KeyboardAction.Close)).toBe(' (Esc)');
	});
});
