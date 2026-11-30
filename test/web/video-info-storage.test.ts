import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StorageDatabase } from '../../web/src/storage/database';
import { LocalStorageStorageEngine } from '../../web/src/storage/engines/local-storage';
import { setStorageDatabase } from '../../web/src/storage';
import { PLAYER_STORAGE_SCHEMA } from '../../web/src/storage/schema';
import { VideoInfoStorage } from '../../web/src/utils/videoInfoStorage';

const TEST_SCHEMA = {
	...PLAYER_STORAGE_SCHEMA,
	tables: PLAYER_STORAGE_SCHEMA.tables.map((table) => ({ ...table, flushDelay: 0 })),
};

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

let fake: ReturnType<typeof createFakeLocalStorage>;

beforeEach(() => {
	fake = createFakeLocalStorage();
	vi.stubGlobal('localStorage', fake);
	setStorageDatabase(new StorageDatabase(new LocalStorageStorageEngine({ prefix: 'video:' }), TEST_SCHEMA));
});

afterEach(() => {
	vi.unstubAllGlobals();
	setStorageDatabase(null);
});

describe('VideoInfoStorage 表映射', () => {
	it('设置读写与默认值', async () => {
		expect(await VideoInfoStorage.get('missing', 10)).toBe(10);
		await VideoInfoStorage.set('volume', 42);
		expect(await VideoInfoStorage.get('volume', 10)).toBe(42);
	});

	it('series、season、episode 分层字段互不覆盖', async () => {
		const storage = VideoInfoStorage.create('series-A', 'season-1', 'episode-1');
		await storage.setSeries('lastSeasonId', 'season-1');
		await storage.setSeries('lastEpisodeId', 'episode-1');
		await storage.setSeason('subtitleTrack', 2);
		await storage.setEpisode(VideoInfoStorage.CURRENT_TIME_FIELD, 30);

		expect(await storage.getSeries('lastSeasonId')).toBe('season-1');
		expect(await storage.getSeries('lastEpisodeId')).toBe('episode-1');
		expect(await storage.getSeason('subtitleTrack')).toBe(2);
		expect(await storage.getEpisode(VideoInfoStorage.CURRENT_TIME_FIELD)).toBe(30);
	});

	it('不同季/集的同名字段按复合主键隔离', async () => {
		const first = VideoInfoStorage.create('series-A', 'season-1', 'episode-1');
		const second = VideoInfoStorage.create('series-A', 'season-2', 'episode-1');
		await first.setEpisode(VideoInfoStorage.CURRENT_TIME_FIELD, 10);
		await second.setEpisode(VideoInfoStorage.CURRENT_TIME_FIELD, 20);
		expect(await first.getEpisode(VideoInfoStorage.CURRENT_TIME_FIELD)).toBe(10);
		expect(await second.getEpisode(VideoInfoStorage.CURRENT_TIME_FIELD)).toBe(20);
	});

	it('一次写入多个 series 字段，互不覆盖', async () => {
		const storage = VideoInfoStorage.create('series-A', 'season-1', 'episode-1');
		await storage.setSeriesFields({ lastSeasonId: 'season-1', lastEpisodeId: 'episode-1' });
		expect(await storage.getSeries('lastSeasonId')).toBe('season-1');
		expect(await storage.getSeries('lastEpisodeId')).toBe('episode-1');
	});

	it('删除最后一个字段时移除整行，避免空行堆积', async () => {
		const storage = VideoInfoStorage.create('series-B', 'season-1', 'episode-1');
		await storage.setEpisode(VideoInfoStorage.CURRENT_TIME_FIELD, 8);
		expect(await storage.deleteEpisode(VideoInfoStorage.CURRENT_TIME_FIELD)).toBe(true);
		expect(await storage.getEpisode(VideoInfoStorage.CURRENT_TIME_FIELD)).toBeUndefined();
		expect(fake.data.get('video:episode_state')).toBeUndefined();
	});

	it('新数据库实例从同一引擎重新加载已落盘数据', async () => {
		const storage = VideoInfoStorage.create('series-C', 'season-1', 'episode-1');
		await storage.setEpisode(VideoInfoStorage.CURRENT_TIME_FIELD, 55);

		setStorageDatabase(new StorageDatabase(new LocalStorageStorageEngine({ prefix: 'video:' }), TEST_SCHEMA));
		expect(await storage.getEpisode(VideoInfoStorage.CURRENT_TIME_FIELD)).toBe(55);
	});
});
