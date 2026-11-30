import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetObsoleteStorage } from '../../web/src/storage/reset';

const TABLE_KEY = 'anime-video:storage:settings';
const RESET_MARKER = 'anime-video:storage:reset';
/** 主题键由 `themeStorage` 私有维护，首帧必须同步读取，不属于旧数据 */
const THEME_KEY = 'theme';

function createFakeLocalStorage() {
	const data = new Map<string, string>();
	return {
		data,
		getItem: (key: string) => data.get(key) ?? null,
		setItem: (key: string, value: string) => {
			data.set(key, value);
		},
		removeItem: (key: string) => {
			data.delete(key);
		},
	};
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('旧版浏览器存储重置', () => {
	it('首次启动删除旧键，保留主题与新表数据', () => {
		const fake = createFakeLocalStorage();
		fake.data.set('videoInfo', '[]');
		fake.data.set('volume', JSON.stringify({ v: 30 }));
		fake.data.set('indexFilter', '{}');
		fake.data.set(THEME_KEY, 'dark');
		fake.data.set(TABLE_KEY, '[]');
		vi.stubGlobal('localStorage', fake);

		resetObsoleteStorage();

		expect(fake.data.has('videoInfo')).toBe(false);
		expect(fake.data.has('volume')).toBe(false);
		expect(fake.data.has('indexFilter')).toBe(false);
		expect(fake.data.get(THEME_KEY)).toBe('dark');
		expect(fake.data.get(TABLE_KEY)).toBe('[]');
		expect(fake.data.get(RESET_MARKER)).toBe('1');
	});

	it('已写标记后不再重复清理', () => {
		const fake = createFakeLocalStorage();
		fake.data.set(RESET_MARKER, '1');
		fake.data.set('volume', JSON.stringify({ v: 30 }));
		vi.stubGlobal('localStorage', fake);

		resetObsoleteStorage();

		expect(fake.data.get('volume')).toBe(JSON.stringify({ v: 30 }));
	});

	it('localStorage 不可用时静默返回', () => {
		vi.stubGlobal('localStorage', undefined);
		expect(() => resetObsoleteStorage()).not.toThrow();
	});
});
