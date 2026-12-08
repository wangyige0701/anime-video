import { describe, expect, it } from 'vitest';
import type { LibraryIdMap } from '~types/videos';
import type { StorageDatabase } from '@/storage/database';
import type { StorageRow } from '@/storage/types';
import { STORAGE_TABLE } from '@/storage/schema';
import { applyIdMap, ID_MAP_APPLIED_KEY } from '@/utils/idMigration';

class FakeTable {
	public readonly rows = new Map<string, StorageRow>();

	async get(key: string) {
		return this.rows.get(key);
	}

	async list() {
		return [...this.rows.values()];
	}

	async set(row: StorageRow) {
		this.rows.set(row.key, row);
		return true;
	}

	async setMany(rows: readonly StorageRow[]) {
		for (const row of rows) {
			this.rows.set(row.key, row);
		}
		return true;
	}

	async deleteMany(keys: readonly string[]) {
		for (const key of keys) {
			this.rows.delete(key);
		}
		return true;
	}
}

function createDatabase(seed: Record<string, StorageRow[]>) {
	const tables = new Map<string, FakeTable>();
	for (const [name, rows] of Object.entries(seed)) {
		const table = new FakeTable();
		for (const row of rows) {
			table.rows.set(row.key, row);
		}
		tables.set(name, table);
	}
	const database = {
		table(name: string) {
			let table = tables.get(name);
			if (!table) {
				table = new FakeTable();
				tables.set(name, table);
			}
			return table;
		},
	} as unknown as StorageDatabase;
	return { database, tables };
}

const map: LibraryIdMap = {
	generatedAt: '2026-12-06T19:00:00.000Z',
	series: { 'old-series': 'new-series' },
	seasons: { 'old-season': 'new-season' },
	episodes: { 'old-episode': 'new-episode' },
};

function seedData() {
	return {
		[STORAGE_TABLE.settings]: [{ key: 'lastSeriesId', value: 'old-series' }] as StorageRow[],
		[STORAGE_TABLE.series]: [
			{ key: 'old-series', seriesId: 'old-series', lastSeasonId: 'old-season', lastEpisodeId: 'old-episode' },
		],
		[STORAGE_TABLE.season]: [
			{ key: 'old-season', seriesId: 'old-series', seasonId: 'old-season', subtitleTrack: 2 },
		],
		[STORAGE_TABLE.episode]: [
			{
				key: 'old-episode',
				seriesId: 'old-series',
				seasonId: 'old-season',
				episodeId: 'old-episode',
				currentTime: 120,
			},
		],
		[STORAGE_TABLE.collect]: [{ key: 'old-series', seriesId: 'old-series', position: 3 }],
		[STORAGE_TABLE.history]: [{ key: 'old-series', seriesId: 'old-series', viewedAt: 1700000000000 }],
	};
}

describe('本地 id 重映射', () => {
	it('主键与业务列一起改，其它字段原样保留', async () => {
		const { database, tables } = createDatabase(seedData());
		const result = await applyIdMap(database, map);

		expect(result).toEqual({ applied: true, migrated: 6 });

		const series = tables.get(STORAGE_TABLE.series)!;
		expect(series.rows.has('old-series')).toBe(false);
		expect(series.rows.get('new-series')).toEqual({
			key: 'new-series',
			seriesId: 'new-series',
			lastSeasonId: 'new-season',
			lastEpisodeId: 'new-episode',
		});

		expect(tables.get(STORAGE_TABLE.season)!.rows.get('new-season')).toEqual({
			key: 'new-season',
			seriesId: 'new-series',
			seasonId: 'new-season',
			subtitleTrack: 2,
		});

		expect(tables.get(STORAGE_TABLE.episode)!.rows.get('new-episode')).toEqual({
			key: 'new-episode',
			seriesId: 'new-series',
			seasonId: 'new-season',
			episodeId: 'new-episode',
			currentTime: 120,
		});

		expect(tables.get(STORAGE_TABLE.collect)!.rows.get('new-series')).toEqual({
			key: 'new-series',
			seriesId: 'new-series',
			position: 3,
		});
		expect(tables.get(STORAGE_TABLE.history)!.rows.get('new-series')).toEqual({
			key: 'new-series',
			seriesId: 'new-series',
			viewedAt: 1700000000000,
		});

		expect(tables.get(STORAGE_TABLE.settings)!.rows.get(ID_MAP_APPLIED_KEY)?.value).toBe(map.generatedAt);
		// settings 里的 lastSeriesId 不是表主键，必须单独按值改写
		expect(tables.get(STORAGE_TABLE.settings)!.rows.get('lastSeriesId')?.value).toBe('new-series');
	});

	it('同一份映射只应用一次', async () => {
		const { database, tables } = createDatabase(seedData());
		await applyIdMap(database, map);
		const second = await applyIdMap(database, map);
		expect(second).toEqual({ applied: false, migrated: 0 });
		// 新 id 不能被第二次应用误伤
		expect(tables.get(STORAGE_TABLE.series)!.rows.has('new-series')).toBe(true);
	});

	it('映射比已应用版本旧时跳过', async () => {
		const seed = seedData();
		seed[STORAGE_TABLE.settings] = [{ key: ID_MAP_APPLIED_KEY, value: '2026-12-07T00:00:00.000Z' }];
		const { database } = createDatabase(seed);
		expect(await applyIdMap(database, map)).toEqual({ applied: false, migrated: 0 });
	});

	it('映射里没有的 id 原样保留', async () => {
		const seed = seedData();
		seed[STORAGE_TABLE.history]!.push({ key: 'other-series', seriesId: 'other-series', viewedAt: 1 });
		const { database, tables } = createDatabase(seed);
		await applyIdMap(database, map);
		expect(tables.get(STORAGE_TABLE.history)!.rows.get('other-series')?.seriesId).toBe('other-series');
	});

	it('同一集换源两次（A→B→C）时顺着链走到终点，不停在中间 id', async () => {
		// 离线两轮的设备：本地还是 A，服务端已经追加了 A→B、B→C
		const chained: LibraryIdMap = {
			generatedAt: '2026-12-08T20:00:00.000Z',
			series: {},
			seasons: {},
			episodes: { 'episode-a': 'episode-b', 'episode-b': 'episode-c' },
		};
		const { database, tables } = createDatabase({
			[STORAGE_TABLE.settings]: [] as StorageRow[],
			[STORAGE_TABLE.episode]: [
				{ key: 'episode-a', seriesId: 's', seasonId: 'sea', episodeId: 'episode-a', currentTime: 42 },
			],
		});

		await applyIdMap(database, chained);
		const rows = [...tables.get(STORAGE_TABLE.episode)!.rows.values()];
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({ key: 'episode-c', episodeId: 'episode-c', currentTime: 42 });
	});

	it('映射出现环时停在当前值，不无限循环', async () => {
		const cyclic: LibraryIdMap = {
			generatedAt: '2026-12-08T20:00:00.000Z',
			series: {},
			seasons: {},
			episodes: { a: 'b', b: 'a' },
		};
		const { database, tables } = createDatabase({
			[STORAGE_TABLE.settings]: [] as StorageRow[],
			[STORAGE_TABLE.episode]: [{ key: 'a', seriesId: 's', seasonId: 'sea', episodeId: 'a' }],
		});

		await applyIdMap(database, cyclic);
		const rows = [...tables.get(STORAGE_TABLE.episode)!.rows.values()];
		// b→a 会绕回起点：停在 b，只写一行，不产生 a 与 b 互相覆盖的抖动
		expect(rows).toHaveLength(1);
		expect(rows[0]!.key).toBe('b');
	});
});
