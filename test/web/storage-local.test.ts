import { afterEach, describe, expect, it, vi } from 'vitest';
import { StorageDatabase } from '../../web/src/storage/database';
import { LocalStorageStorageEngine } from '../../web/src/storage/engines/local-storage';
import { PLAYER_STORAGE_SCHEMA, STORAGE_TABLE } from '../../web/src/storage/schema';
import { parseStorageSchema } from '../../web/src/storage/schema-parser';
import type { StorageRow } from '../../web/src/storage/types';

const TEST_SCHEMA = {
	...PLAYER_STORAGE_SCHEMA,
	tables: PLAYER_STORAGE_SCHEMA.tables.map((table) => ({ ...table, flushDelay: 0 })),
};

interface EpisodeRow extends StorageRow {
	currentTime?: number;
}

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

describe('StorageDatabase + localStorage 引擎', () => {
	it('按表写入、读取、删除并落盘到 localStorage', async () => {
		const fake = createFakeLocalStorage();
		vi.stubGlobal('localStorage', fake);
		const database = new StorageDatabase(new LocalStorageStorageEngine({ prefix: 'test:' }), TEST_SCHEMA);
		const table = database.table<EpisodeRow>(STORAGE_TABLE.episode);
		await table.set({ key: 'series:season:episode', currentTime: 12, episodeId: 'episode' });
		expect(await table.get('series:season:episode')).toMatchObject({ currentTime: 12 });

		const another = new StorageDatabase(new LocalStorageStorageEngine({ prefix: 'test:' }), TEST_SCHEMA);
		expect(await another.table<EpisodeRow>(STORAGE_TABLE.episode).get('series:season:episode')).toMatchObject({
			currentTime: 12,
		});

		await table.delete('series:season:episode');
		expect(await table.get('series:season:episode')).toBeUndefined();
		expect(fake.data.has('test:episode_state')).toBe(false);
	});

	it('批量写入只序列化一次，列表能读到全部行', async () => {
		const fake = createFakeLocalStorage();
		vi.stubGlobal('localStorage', fake);
		const database = new StorageDatabase(new LocalStorageStorageEngine({ prefix: 'batch:' }), TEST_SCHEMA);
		const table = database.table<EpisodeRow>(STORAGE_TABLE.episode);
		await table.setMany([
			{ key: 'e1', episodeId: 'e1', currentTime: 1 },
			{ key: 'e2', episodeId: 'e2', currentTime: 2 },
		]);
		expect((await table.list()).map((row) => row.key).sort()).toEqual(['e1', 'e2']);
		const raw = fake.data.get('batch:episode_state');
		expect(raw).toContain('"e1"');
		expect(raw).toContain('"e2"');
	});

	it('损坏的表内容按空表处理', async () => {
		const fake = createFakeLocalStorage();
		fake.data.set('broken:episode_state', '{not-json');
		vi.stubGlobal('localStorage', fake);
		const database = new StorageDatabase(new LocalStorageStorageEngine({ prefix: 'broken:' }), TEST_SCHEMA);
		expect(await database.table(STORAGE_TABLE.episode).list()).toEqual([]);
	});
});

describe('localStorage 容量淘汰', () => {
	it('超过预算时淘汰最久行，persistent 设置保留', async () => {
		const fake = createFakeLocalStorage();
		vi.stubGlobal('localStorage', fake);
		const engine = new LocalStorageStorageEngine({ prefix: 'cap:', maxChars: 800 });
		await engine.open(parseStorageSchema(PLAYER_STORAGE_SCHEMA));
		await engine.set(STORAGE_TABLE.settings, { key: 'preference', value: 'x'.repeat(200), updatedAt: 100 });
		for (let index = 0; index < 10; index++) {
			await engine.set(STORAGE_TABLE.episode, {
				key: `e${index}`,
				episodeId: `e${index}`,
				currentTime: index,
				updatedAt: index,
			});
		}
		expect(await engine.get(STORAGE_TABLE.settings, 'preference')).toMatchObject({ key: 'preference' });
		expect(await engine.get(STORAGE_TABLE.episode, 'e0')).toBeUndefined();
		expect(await engine.get(STORAGE_TABLE.episode, 'e9')).toMatchObject({ currentTime: 9 });
	});
});
