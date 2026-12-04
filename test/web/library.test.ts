import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StorageDatabase } from '../../web/src/storage/database';
import { LocalStorageStorageEngine } from '../../web/src/storage/engines/local-storage';
import { setStorageDatabase } from '../../web/src/storage';
import { PLAYER_STORAGE_SCHEMA } from '../../web/src/storage/schema';
import {
	HISTORY_LIMIT,
	pickSeries,
	sortCollectIds,
	toHistoryEntries,
	upsertHistoryEntry,
} from '../../web/src/utils/library';
import { LibraryStorage } from '../../web/src/utils/libraryStorage';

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
	setStorageDatabase(new StorageDatabase(new LocalStorageStorageEngine({ prefix: 'library:' }), TEST_SCHEMA));
});

afterEach(() => {
	vi.unstubAllGlobals();
	setStorageDatabase(null);
});

describe('收藏顺序', () => {
	it('按 position 升序，缺失或非法位置排到末尾', () => {
		const ids = sortCollectIds([
			{ seriesId: 'b', position: 1 },
			{ seriesId: 'a', position: 0 },
			{ seriesId: 'c', position: Number.NaN },
		]);
		expect(ids).toEqual(['a', 'b', 'c']);
	});

	it('跳过没有 seriesId 的脏行', () => {
		expect(
			sortCollectIds([
				{ seriesId: '', position: 0 },
				{ seriesId: 'a', position: 1 },
			]),
		).toEqual(['a']);
	});

	it('位置非法时保持读取顺序，不会因为 NaN 比较变成随机序', () => {
		const rows = [
			{ seriesId: 'a', position: Number.NaN },
			{ seriesId: 'b', position: Number.NaN },
			{ seriesId: 'c', position: 0 },
		];
		expect(sortCollectIds(rows)).toEqual(['c', 'a', 'b']);
		expect(sortCollectIds(rows)).toEqual(sortCollectIds([...rows].reverse().reverse()));
	});
});

describe('浏览历史', () => {
	it('读取时最近在前，同一系列只保留最新时间', () => {
		const entries = toHistoryEntries([
			{ seriesId: 'a', viewedAt: 100 },
			{ seriesId: 'b', viewedAt: 300 },
			{ seriesId: 'a', viewedAt: 200 },
		]);
		expect(entries).toEqual([
			{ seriesId: 'b', viewedAt: 300 },
			{ seriesId: 'a', viewedAt: 200 },
		]);
	});

	it('再次浏览把该系列挪到最前，不产生重复条目', () => {
		const entries = upsertHistoryEntry(
			[
				{ seriesId: 'a', viewedAt: 100 },
				{ seriesId: 'b', viewedAt: 90 },
			],
			'a',
			200,
		);
		expect(entries).toEqual([
			{ seriesId: 'a', viewedAt: 200 },
			{ seriesId: 'b', viewedAt: 90 },
		]);
	});

	it('超过上限时从末尾截断', () => {
		const entries = Array.from({ length: HISTORY_LIMIT }, (_, index) => ({
			seriesId: `id-${index}`,
			viewedAt: 1000 - index,
		}));
		const next = upsertHistoryEntry(entries, 'new', 2000);
		expect(next).toHaveLength(HISTORY_LIMIT);
		expect(next[0]!.seriesId).toBe('new');
		// 最旧的一条被挤出去，其余顺序不变
		expect(next.some((entry) => entry.seriesId === `id-${HISTORY_LIMIT - 1}`)).toBe(false);
	});
});

describe('按 id 取系列', () => {
	it('按给定顺序返回，跳过已失效的 id 并去重', () => {
		const lookup = new Map([
			['a', { id: 'a', name: 'A' }],
			['b', { id: 'b', name: 'B' }],
		]);
		expect(pickSeries(['b', 'missing', 'a', 'a'], lookup)).toEqual([
			{ id: 'b', name: 'B' },
			{ id: 'a', name: 'A' },
		]);
	});
});

describe('LibraryStorage 落盘', () => {
	it('收藏整表重写：顺序写入 position，取消的行被删除', async () => {
		await LibraryStorage.writeCollect(['a', 'b', 'c']);
		expect(await LibraryStorage.readCollectIds()).toEqual(['a', 'b', 'c']);

		await LibraryStorage.writeCollect(['c', 'a']);
		expect(await LibraryStorage.readCollectIds()).toEqual(['c', 'a']);
	});

	it('历史写入是覆盖，不是追加', async () => {
		await LibraryStorage.recordHistory('a', 100);
		await LibraryStorage.recordHistory('b', 200);
		await LibraryStorage.recordHistory('a', 300);
		expect(await LibraryStorage.readHistory()).toEqual([
			{ seriesId: 'a', viewedAt: 300 },
			{ seriesId: 'b', viewedAt: 200 },
		]);
	});

	it('可按 id 删除，也能整表清空', async () => {
		await LibraryStorage.recordHistory('a', 100);
		await LibraryStorage.recordHistory('b', 200);
		await LibraryStorage.deleteHistory(['a']);
		expect(await LibraryStorage.readHistory()).toEqual([{ seriesId: 'b', viewedAt: 200 }]);
		await LibraryStorage.clearHistory();
		expect(await LibraryStorage.readHistory()).toEqual([]);
	});
});
