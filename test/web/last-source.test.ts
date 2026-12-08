import { afterEach, describe, expect, it } from 'vitest';
import type { StorageDatabase } from '@/storage/database';
import type { StorageRow } from '@/storage/types';
import { STORAGE_TABLE } from '@/storage/schema';
import { setStorageDatabase } from '@/storage';
import { lastSourceKey, readLastSource, writeLastSource } from '@/utils/lastSource';

class FakeTable {
	public readonly rows = new Map<string, StorageRow>();

	async get(key: string) {
		return this.rows.get(key);
	}

	async set(row: StorageRow) {
		this.rows.set(row.key, row);
		return true;
	}
}

function installDatabase() {
	const tables = new Map<string, FakeTable>();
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
	// 先建出 settings 表，用例才能往里塞脏数据
	database.table(STORAGE_TABLE.settings);
	setStorageDatabase(database);
	return tables;
}

afterEach(() => {
	setStorageDatabase(null);
});

describe('上次来源记录', () => {
	it('按系列写进 settings 表，读回来的字段完整', async () => {
		const tables = installDatabase();
		await writeLastSource('series-1', {
			publishGroupId: '338',
			groupName: 'NC-Raws',
			providerId: 'mikan',
			baseUrl: 'https://mikanime.tv',
		});

		const row = tables.get(STORAGE_TABLE.settings)!.rows.get(lastSourceKey('series-1'));
		expect(row?.value).toMatchObject({ publishGroupId: '338', groupName: 'NC-Raws' });

		const record = await readLastSource('series-1');
		expect(record).toMatchObject({ publishGroupId: '338', groupName: 'NC-Raws', providerId: 'mikan' });
		expect(record!.updatedAt).toBeGreaterThan(0);
	});

	it('没有记录时返回 null，空系列 id 不写也不读', async () => {
		const tables = installDatabase();
		expect(await readLastSource('series-2')).toBeNull();

		await writeLastSource('', { publishGroupId: '1', groupName: 'X', providerId: 'mikan', baseUrl: '' });
		expect(tables.get(STORAGE_TABLE.settings)?.rows.size ?? 0).toBe(0);
	});

	it('脏记录按空串兜底，不抛错', async () => {
		const tables = installDatabase();
		tables.get(STORAGE_TABLE.settings)?.rows.set(lastSourceKey('series-3'), {
			key: lastSourceKey('series-3'),
			value: { groupName: 42, publishGroupId: null },
		});
		const record = await readLastSource('series-3');
		expect(record).toEqual({ publishGroupId: '', groupName: '', providerId: 'mikan', baseUrl: '', updatedAt: 0 });

		tables.get(STORAGE_TABLE.settings)?.rows.set(lastSourceKey('series-4'), {
			key: lastSourceKey('series-4'),
			value: 'not-an-object',
		});
		expect(await readLastSource('series-4')).toBeNull();
	});
});
