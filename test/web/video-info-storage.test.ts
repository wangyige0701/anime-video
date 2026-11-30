import { afterEach, describe, expect, it, vi } from 'vitest';
import { VIDEO_INFO_STORAGE_KEY } from '../../web/src/config/constants';
import { setStorageDriver } from '../../web/src/storage';
import { createLocalStorageStorage } from '../../web/src/storage/local-storage';
import type { AppStorage } from '../../web/src/storage/types';
import { VideoInfoStorage } from '../../web/src/utils/videoInfoStorage';

interface StoredEnvelope {
	v: Array<{
		seriesId: string;
		seasons: Array<{
			seasonId: string;
			episodes: Array<Record<string, unknown>>;
		}>;
	}>;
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
	vi.useRealTimers();
	setStorageDriver(createLocalStorageStorage());
});

describe('VideoInfoStorage 通过统一存储入口落盘', () => {
	it('series 字段先更新内存态，再按延迟写入驱动', async () => {
		vi.useFakeTimers();
		const memory = createMemoryStorage();
		setStorageDriver(memory.storage);
		const storage = VideoInfoStorage.create('series-storage-test', 'season-1', 'episode-1');

		await storage.setSeries('lastSeasonId', 'season-1');
		expect(await storage.getSeries('lastSeasonId')).toBe('season-1');

		await vi.advanceTimersByTimeAsync(700);
		const envelope = memory.data.get(VIDEO_INFO_STORAGE_KEY) as StoredEnvelope;
		expect(envelope.v.find((series) => series.seriesId === 'series-storage-test')).toBeDefined();
	});

	it('episode 进度写入后能从同一层读取，删除后不再返回', async () => {
		vi.useFakeTimers();
		const memory = createMemoryStorage();
		setStorageDriver(memory.storage);
		const storage = VideoInfoStorage.create('series-progress-test', 'season-1', 'episode-1');

		await storage.setEpisode(VideoInfoStorage.CURRENT_TIME_FIELD, 12);
		expect(await storage.getEpisode(VideoInfoStorage.CURRENT_TIME_FIELD)).toBe(12);

		await vi.advanceTimersByTimeAsync(700);
		const envelope = memory.data.get(VIDEO_INFO_STORAGE_KEY) as StoredEnvelope;
		const series = envelope.v.find((item) => item.seriesId === 'series-progress-test');
		expect(series?.seasons[0]?.episodes[0]?.[VideoInfoStorage.CURRENT_TIME_FIELD]).toBeDefined();

		await storage.deleteEpisode(VideoInfoStorage.CURRENT_TIME_FIELD);
		expect(await storage.getEpisode(VideoInfoStorage.CURRENT_TIME_FIELD)).toBeUndefined();
	});

	it('持久化字段不过期，普通字段超过 30 天后返回默认值', async () => {
		vi.useFakeTimers();
		const memory = createMemoryStorage();
		setStorageDriver(memory.storage);
		const now = Date.now();
		memory.data.set('preference-key', { v: 'value', t: now, __persist: true });
		memory.data.set('transient-key', { v: 'value', t: now - 31 * 24 * 60 * 60 * 1000, __persist: false });

		expect(await VideoInfoStorage.get('preference-key', 'fallback')).toBe('value');
		expect(await VideoInfoStorage.get('transient-key', 'fallback')).toBe('fallback');
		expect(memory.data.has('transient-key')).toBe(false);
	});
});
