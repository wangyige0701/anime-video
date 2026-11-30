import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { setStorageDatabase } from '@/storage';
import { StorageDatabase } from '@/storage/database';
import { LocalStorageStorageEngine } from '@/storage/engines/local-storage';
import { PLAYER_STORAGE_SCHEMA } from '@/storage/schema';
import { usePlayerStore } from '@/stores/player';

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

const video = {
	seriesId: 'series-store-test',
	seriesTitle: '系列',
	seasonId: 'season-store-test',
	seasonTitle: '第一季',
	episodeId: 'episode-store-test',
	episodeTitle: '第一集',
	videoPath: 'episode.mkv',
};

beforeEach(() => {
	vi.useFakeTimers();
	setActivePinia(createPinia());
	vi.stubGlobal('localStorage', createFakeLocalStorage());
	setStorageDatabase(new StorageDatabase(new LocalStorageStorageEngine({ prefix: 'store:' }), TEST_SCHEMA));
});

afterEach(() => {
	vi.clearAllTimers();
	vi.useRealTimers();
	setStorageDatabase(null);
	vi.unstubAllGlobals();
});

describe('usePlayerStore 门面', () => {
	it('初始化读取持久偏好，无记录时使用默认值', async () => {
		const store = usePlayerStore();
		await store.initialize();
		expect(store.volume).toBe(100);
		expect(store.isAutoPlay).toBe(true);
		expect(store.isSubtitleTrack).toBe(true);
		expect(store.isSupportedHls).toBe(false);
		expect(store.isSupportedNative).toBe(false);
	});

	it('setVideo 写入媒体身份与最近观看，并重置播放状态', async () => {
		const store = usePlayerStore();
		await store.setVideo(video);
		expect(store.seriesId).toBe(video.seriesId);
		expect(store.seasonId).toBe(video.seasonId);
		expect(store.episodeId).toBe(video.episodeId);
		expect(store.seriesTitle).toBe(video.seriesTitle);
		expect(store.videoPath).toBe(video.videoPath);
		expect(store.lastEpisodeId).toBe(video.episodeId);
		expect(store.currentTime).toBe(0);
		expect(store.isPlaying).toBe(false);

		store.play();
		store.seek(30);
		expect(store.isPlaying).toBe(true);
		expect(store.currentTime).toBe(30);
	});

	it('重置清空媒体与会话，但保留音量偏好', async () => {
		const store = usePlayerStore();
		await store.setVideo(video);
		store.setVolume(80);
		await vi.advanceTimersByTimeAsync(700);

		store.reset();
		expect(store.seriesId).toBe('');
		expect(store.episodeId).toBe('');
		expect(store.lastEpisodeId).toBe('');
		expect(store.currentTime).toBe(0);
		expect(store.volume).toBe(80);
	});

	it('销毁媒体层时保留系列与最近观看', async () => {
		const store = usePlayerStore();
		await store.setVideo(video);

		// VideoPlayer 卸载走 reset(true)：关闭播放器后详情页仍要标注最后观看
		store.reset(true);
		expect(store.seriesId).toBe(video.seriesId);
		expect(store.episodeId).toBe('');
		expect(store.lastEpisodeId).toBe(video.episodeId);
	});

	it('音量超出范围时收敛到 0..100', async () => {
		const store = usePlayerStore();
		store.setVolume(140);
		expect(store.volume).toBe(100);
		store.setVolume(-10);
		expect(store.volume).toBe(0);
		await vi.advanceTimersByTimeAsync(200);
	});
});
