import { afterEach, describe, expect, it, vi } from 'vitest';
import { appStorage, setStorageDriver } from '../../web/src/storage';
import { createLocalStorageStorage } from '../../web/src/storage/local-storage';
import type { AppStorage } from '../../web/src/storage/types';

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

function createMemoryStorage() {
	const data = new Map<string, unknown>();
	const storage: AppStorage = {
		async get<T>(key: string) {
			return data.get(key) as T | undefined;
		},
		async set<T>(key: string, value: T) {
			data.set(key, value);
		},
		async remove(key: string) {
			data.delete(key);
		},
	};
	return { storage, data };
}

afterEach(() => {
	vi.unstubAllGlobals();
	setStorageDriver(createLocalStorageStorage());
});

describe('localStorage 驱动', () => {
	it('按 JSON 读写对象与数组', async () => {
		vi.stubGlobal('localStorage', createFakeLocalStorage());
		const storage = createLocalStorageStorage();
		await storage.set('object', { a: 1, b: ['x'] });
		expect(await storage.get('object')).toEqual({ a: 1, b: ['x'] });
	});

	it('键不存在或内容损坏时返回 undefined', async () => {
		const fake = createFakeLocalStorage();
		vi.stubGlobal('localStorage', fake);
		const storage = createLocalStorageStorage();
		expect(await storage.get('missing')).toBeUndefined();
		fake.data.set('broken', '{not-json');
		expect(await storage.get('broken')).toBeUndefined();
	});

	it('写入失败时不抛出，随后删除也能正常返回', async () => {
		vi.stubGlobal('localStorage', {
			...createFakeLocalStorage(),
			setItem: () => {
				throw new Error('quota exceeded');
			},
		});
		const storage = createLocalStorageStorage();
		await expect(storage.set('key', 'value')).resolves.toBeUndefined();
		await expect(storage.remove('key')).resolves.toBeUndefined();
	});

	it('值为 undefined 时删除现有键而不是写入字符串', async () => {
		const fake = createFakeLocalStorage();
		vi.stubGlobal('localStorage', fake);
		const storage = createLocalStorageStorage();
		await storage.set('key', 'value');
		await storage.set('key', undefined);
		expect(fake.data.has('key')).toBe(false);
	});

	it('没有 localStorage 时不抛出', async () => {
		const storage = createLocalStorageStorage();
		await expect(storage.get('key')).resolves.toBeUndefined();
		await expect(storage.set('key', 1)).resolves.toBeUndefined();
		await expect(storage.remove('key')).resolves.toBeUndefined();
	});
});

describe('统一入口', () => {
	it('转发到当前驱动，并支持运行时替换', async () => {
		const memory = createMemoryStorage();
		setStorageDriver(memory.storage);
		await appStorage.set('key', { value: 1 });
		expect(memory.data.get('key')).toEqual({ value: 1 });
		expect(await appStorage.get('key')).toEqual({ value: 1 });
		await appStorage.remove('key');
		expect(memory.data.has('key')).toBe(false);
	});
});
