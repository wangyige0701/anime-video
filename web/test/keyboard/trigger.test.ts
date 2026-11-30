import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { effectScope } from 'vue';
import { KeyboardAction, useKeyboardAction } from '@/keyboard/action';
import { triggerKeyboardEvent } from '@/keyboard/trigger';

const close = vi.fn();
const exitFullscreen = vi.fn();
let scope: ReturnType<typeof effectScope>;

beforeAll(() => {
	scope = effectScope();
	scope.run(() => {
		useKeyboardAction(KeyboardAction.Close, close);
		useKeyboardAction(KeyboardAction.ExitFullscreen, exitFullscreen);
	});
});

afterAll(() => {
	scope.stop();
});

afterEach(() => {
	close.mockClear();
	exitFullscreen.mockClear();
});

function createEvent(init: {
	code: string;
	ctrlKey?: boolean;
	altKey?: boolean;
	shiftKey?: boolean;
	metaKey?: boolean;
}) {
	return {
		code: init.code,
		altKey: init.altKey ?? false,
		ctrlKey: init.ctrlKey ?? false,
		shiftKey: init.shiftKey ?? false,
		metaKey: init.metaKey ?? false,
		preventDefault: vi.fn(),
		stopPropagation: vi.fn(),
	} as unknown as KeyboardEvent;
}

describe('triggerKeyboardEvent', () => {
	it('Esc 只触发退出全屏，不会关闭播放器', () => {
		const event = createEvent({ code: 'Escape' });
		triggerKeyboardEvent(event);
		expect(exitFullscreen).toHaveBeenCalledTimes(1);
		expect(close).not.toHaveBeenCalled();
		expect(event.preventDefault).toHaveBeenCalled();
	});

	it('Ctrl+Esc 触发关闭，不触发退出全屏', () => {
		const event = createEvent({ code: 'Escape', ctrlKey: true });
		triggerKeyboardEvent(event);
		expect(close).toHaveBeenCalledTimes(1);
		expect(exitFullscreen).not.toHaveBeenCalled();
	});

	it('未绑定的按键不拦截默认行为', () => {
		const event = createEvent({ code: 'KeyZ' });
		triggerKeyboardEvent(event);
		expect(event.preventDefault).not.toHaveBeenCalled();
		expect(event.stopPropagation).not.toHaveBeenCalled();
	});
});
