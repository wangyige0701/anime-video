import type { AppStorage } from './types';

/**
 * 取当前环境的 localStorage。
 *
 * 每次调用重新读取：部分浏览器在隐私模式下访问 `localStorage` 属性本身就会抛错，
 * 不能在模块初始化时缓存；测试也可以替换全局对象后再调用。
 */
function getLocalStorage(): Storage | null {
	try {
		return typeof localStorage === 'undefined' ? null : localStorage;
	} catch {
		return null;
	}
}

/**
 * 浏览器 localStorage 驱动。
 *
 * 值与 `VideoInfoStorage` 的历史数据保持一致，仍按 JSON 文本落盘；
 * 解析失败按「没有值」处理，避免一条脏数据让上层初始化失败。
 */
export function createLocalStorageStorage(): AppStorage {
	return {
		async get<T>(key: string) {
			const storage = getLocalStorage();
			if (!storage) {
				return;
			}
			try {
				const raw = storage.getItem(key);
				return raw === null ? undefined : (JSON.parse(raw) as T);
			} catch {
				// 内容损坏或存储被禁用时按无记录处理，由调用方使用默认值
				return;
			}
		},

		async set<T>(key: string, value: T) {
			const storage = getLocalStorage();
			if (!storage) {
				return;
			}
			const raw = JSON.stringify(value);
			try {
				// JSON.stringify 对 undefined / 函数返回 undefined，此时删除键比写入 "undefined" 更安全
				if (raw === undefined) {
					storage.removeItem(key);
					return;
				}
				storage.setItem(key, raw);
			} catch {
				// 配额已满、隐私模式或值不可序列化：静默失败，内存态仍然可用
			}
		},

		async remove(key: string) {
			try {
				getLocalStorage()?.removeItem(key);
			} catch {
				// 存储不可用时删除同样静默失败
			}
		},
	};
}
