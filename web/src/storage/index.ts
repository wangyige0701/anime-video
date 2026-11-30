import { createLocalStorageStorage } from './local-storage';
import type { AppStorage } from './types';

let driver: AppStorage = createLocalStorageStorage();

/**
 * 应用统一存储入口。
 *
 * 入口只做转发，具体实现可以在应用挂载前通过 `setStorageDriver()` 替换
 * （后续 IndexedDB、桌面端或安卓原生桥）。所有方法都是异步的，
 * 调用方不要假设写入在下一个微任务前已经完成。
 */
export const appStorage: AppStorage = {
	async get<T>(key: string) {
		return await driver.get<T>(key);
	},

	async set<T>(key: string, value: T) {
		await driver.set(key, value);
	},

	async remove(key: string) {
		await driver.remove(key);
	},
};

/**
 * 替换底层驱动。
 *
 * 必须在应用挂载前完成：`VideoInfoStorage` 会在首次读取时把整棵数据树
 * 缓存在内存里，挂载后再换驱动会出现「一部分读旧、一部分写新」的分叉。
 */
export function setStorageDriver(next: AppStorage) {
	driver = next;
}
