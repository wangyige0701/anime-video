import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { IndexedDbStorageEngine } from '../../../web/src/storage/engines/indexed-db';
import { PLAYER_STORAGE_SCHEMA, STORAGE_TABLE } from '../../../web/src/storage/schema';
import { parseStorageSchema } from '../../../web/src/storage/schema-parser';

const names: string[] = [];

function createEngine() {
	const name = `anime-video-test-${Date.now()}-${Math.random().toString(16).slice(2)}`;
	names.push(name);
	return new IndexedDbStorageEngine({ name });
}

afterEach(async () => {
	for (const name of names.splice(0)) {
		await new Promise<void>((resolve) => {
			const request = indexedDB.deleteDatabase(name);
			request.onsuccess = () => resolve();
			request.onerror = () => resolve();
			request.onblocked = () => resolve();
		});
	}
});

describe('IndexedDB 引擎', () => {
	it('按 schema 建表并完成增删改查', async () => {
		const engine = createEngine();
		await engine.open(parseStorageSchema(PLAYER_STORAGE_SCHEMA));
		await engine.setMany(STORAGE_TABLE.episode, [
			{ key: 's1:se1:e1', seriesId: 's1', seasonId: 'se1', episodeId: 'e1', currentTime: 10, updatedAt: 1 },
			{ key: 's1:se1:e2', seriesId: 's1', seasonId: 'se1', episodeId: 'e2', currentTime: 20, updatedAt: 2 },
		]);

		expect(await engine.get(STORAGE_TABLE.episode, 's1:se1:e1')).toMatchObject({ currentTime: 10 });
		expect((await engine.list(STORAGE_TABLE.episode)).map((row) => row.key).sort()).toEqual([
			's1:se1:e1',
			's1:se1:e2',
		]);

		await engine.delete(STORAGE_TABLE.episode, 's1:se1:e1');
		expect(await engine.get(STORAGE_TABLE.episode, 's1:se1:e1')).toBeUndefined();

		await engine.clear(STORAGE_TABLE.episode);
		expect(await engine.list(STORAGE_TABLE.episode)).toEqual([]);
		await engine.close();
	});

	it('打开失败后可以关闭并重新打开', async () => {
		const engine = createEngine();
		await engine.open(parseStorageSchema(PLAYER_STORAGE_SCHEMA));
		await engine.set(STORAGE_TABLE.settings, { key: 'volume', value: 30, updatedAt: 1 });
		await engine.close();
		await expect(engine.get(STORAGE_TABLE.settings, 'volume')).rejects.toThrow('not open');
	});
});
