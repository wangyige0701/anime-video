import type { PlaylistEntry } from '@/player/playlist';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { setStorageDatabase } from '@/storage';
import { StorageDatabase } from '@/storage/database';
import { LocalStorageStorageEngine } from '@/storage/engines/local-storage';
import { PLAYER_STORAGE_SCHEMA } from '@/storage/schema';
import { usePlayerStore } from '@/stores/player';
import { bindPlaylist, usePlayerCommands } from '@/player/commands';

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

function entry(seasonId: string, episodeId: string): PlaylistEntry {
	return {
		seriesId: 'series-commands-test',
		seriesTitle: '系列',
		seasonId,
		seasonTitle: seasonId,
		episodeId,
		episodeTitle: episodeId,
		videoPath: `${episodeId}.mkv`,
	};
}

const entries = [entry('season-1', 'episode-1'), entry('season-1', 'episode-2'), entry('season-2', 'episode-3')];

beforeEach(() => {
	vi.useFakeTimers();
	setActivePinia(createPinia());
	vi.stubGlobal('localStorage', createFakeLocalStorage());
	setStorageDatabase(new StorageDatabase(new LocalStorageStorageEngine({ prefix: 'commands:' }), TEST_SCHEMA));
	bindPlaylist(null);
});

afterEach(() => {
	vi.clearAllTimers();
	vi.useRealTimers();
	bindPlaylist(null);
	setStorageDatabase(null);
	vi.unstubAllGlobals();
});

describe('usePlayerCommands', () => {
	it('没有播放列表时前后集都不可用', () => {
		const commands = usePlayerCommands();
		expect(commands.canPrev.value).toBe(false);
		expect(commands.canNext.value).toBe(false);
	});

	it('按当前集计算前后集边界', async () => {
		const store = usePlayerStore();
		const commands = usePlayerCommands();
		bindPlaylist(entries);

		await store.setVideo(entries[0]!);
		expect(commands.currentIndex.value).toBe(0);
		expect(commands.canPrev.value).toBe(false);
		expect(commands.canNext.value).toBe(true);

		await store.setVideo(entries[2]!);
		expect(commands.canPrev.value).toBe(true);
		expect(commands.canNext.value).toBe(false);
	});

	it('next 跨季切到下一集并继续播放', async () => {
		const store = usePlayerStore();
		const commands = usePlayerCommands();
		bindPlaylist(entries);

		await store.setVideo(entries[1]!);
		await commands.next();

		expect(store.episodeId).toBe('episode-3');
		expect(store.seasonId).toBe('season-2');
		expect(store.isPlaying).toBe(true);
	});

	it('已是最后一集或关闭连播时自动连播不切换', async () => {
		const store = usePlayerStore();
		const commands = usePlayerCommands();
		bindPlaylist(entries);

		await store.setVideo(entries[2]!);
		expect(commands.autoNext()).toBe(false);

		await store.setVideo(entries[0]!);
		store.setIsAutoPlay(false);
		expect(commands.autoNext()).toBe(false);

		store.setIsAutoPlay(true);
		expect(commands.autoNext()).toBe(true);
		await vi.advanceTimersByTimeAsync(50);
		expect(store.episodeId).toBe('episode-2');
	});

	it('seekBy 收敛到 0..duration 且不改变播放状态', async () => {
		const store = usePlayerStore();
		const commands = usePlayerCommands();

		store.setDuration(100);
		store.seek(98);
		commands.seekBy(10);
		expect(store.currentTime).toBe(100);
		// 暂停下快进不能顺手起播：服务端分片按请求生成，自动播放会持续拉流
		expect(store.isPlaying).toBe(false);

		store.play();
		commands.seekBy(-1000);
		expect(store.currentTime).toBe(0);
		expect(store.isPlaying).toBe(true);
	});

	it('backToStart 回到开头但不改变播放状态', async () => {
		const store = usePlayerStore();
		const commands = usePlayerCommands();

		store.setDuration(100);
		store.seek(80);
		commands.backToStart();
		expect(store.currentTime).toBe(0);
		expect(store.isPlaying).toBe(false);
	});
});
