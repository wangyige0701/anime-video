import { afterEach, describe, expect, it } from 'vitest';
import type { StorageDatabase } from '@/storage/database';
import type { StorageRow } from '@/storage/types';
import { STORAGE_TABLE } from '@/storage/schema';
import { setStorageDatabase } from '@/storage';
import {
	lastSourceKey,
	readLastSource,
	reconcileLastSource,
	rememberableGroup,
	writeLastSource,
	type LastSourceRecord,
} from '@/utils/lastSource';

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
			subgroupId: '615',
			groupName: 'Kirara Fantasia',
			providerId: 'mikan',
			baseUrl: 'https://mikanime.tv',
		});

		const row = tables.get(STORAGE_TABLE.settings)!.rows.get(lastSourceKey('series-1'));
		expect(row?.value).toMatchObject({ subgroupId: '615', groupName: 'Kirara Fantasia' });

		const record = await readLastSource('series-1');
		expect(record).toMatchObject({ subgroupId: '615', groupName: 'Kirara Fantasia', providerId: 'mikan' });
		expect(record!.updatedAt).toBeGreaterThan(0);
	});

	it('没有记录时返回 null，空系列 id 不写也不读', async () => {
		const tables = installDatabase();
		expect(await readLastSource('series-2')).toBeNull();

		await writeLastSource('', { subgroupId: '1', groupName: 'X', providerId: 'mikan', baseUrl: '' });
		expect(tables.get(STORAGE_TABLE.settings)?.rows.size ?? 0).toBe(0);
	});

	it('脏记录按空串兜底，不抛错', async () => {
		const tables = installDatabase();
		tables.get(STORAGE_TABLE.settings)?.rows.set(lastSourceKey('series-3'), {
			key: lastSourceKey('series-3'),
			value: { groupName: 42, subgroupId: null },
		});
		const record = await readLastSource('series-3');
		expect(record).toEqual({ subgroupId: '', groupName: '', providerId: 'mikan', baseUrl: '', updatedAt: 0 });

		tables.get(STORAGE_TABLE.settings)?.rows.set(lastSourceKey('series-4'), {
			key: lastSourceKey('series-4'),
			value: 'not-an-object',
		});
		expect(await readLastSource('series-4')).toBeNull();
	});
});

function record(partial: Partial<LastSourceRecord>): LastSourceRecord {
	return {
		subgroupId: '',
		groupName: '',
		providerId: 'mikan',
		baseUrl: '',
		updatedAt: 1,
		...partial,
	};
}

describe('上次来源校正与写入', () => {
	it('有站点映射时只记 subgroup 字段；映射失败才退回标题前缀', () => {
		expect(
			rememberableGroup(
				{ groupName: '黒ネズミたち', subgroupId: '615', subgroupName: 'Kirara Fantasia' },
				'黒ネズミたち',
				true,
			),
		).toEqual({ subgroupId: '615', groupName: 'Kirara Fantasia' });
		// 站点组列表可用但条目没映射：不把发布者前缀写成站点组名
		expect(rememberableGroup({ groupName: '未知组' }, '未知组', true)).toBeNull();
		// 番剧页取不到、整组降级：先记前缀，等下次成功搜索再纠正
		expect(rememberableGroup({ groupName: '黒ネズミたち' }, '黒ネズミたち', false)).toEqual({
			subgroupId: '',
			groupName: '黒ネズミたち',
		});
		expect(rememberableGroup({}, void 0, false)).toBeNull();
	});

	it('旧记录把发布者前缀写成组名时，用本次条目的站点映射纠正为站点组', () => {
		const stale = record({ groupName: '黒ネズミたち' });
		const items = [
			{ groupName: '黒ネズミたち', subgroupId: '615', subgroupName: 'Kirara Fantasia' },
			{ groupName: '其他组', subgroupId: '370', subgroupName: 'LoliHouse' },
		];
		expect(reconcileLastSource(stale, items)).toEqual({
			subgroupId: '615',
			groupName: 'Kirara Fantasia',
		});
		// 已经正确时不再写回
		expect(reconcileLastSource(record({ subgroupId: '615', groupName: 'Kirara Fantasia' }), items)).toBeNull();
	});

	it('站点改组名或记录缺 id 时按 id / 名字补齐，不认识的名字保持原样', () => {
		const items = [{ groupName: '黒ネズミたち', subgroupId: '615', subgroupName: 'Kirara Fantasia' }];
		expect(reconcileLastSource(record({ subgroupId: '615', groupName: '旧站名' }), items)).toEqual({
			subgroupId: '615',
			groupName: 'Kirara Fantasia',
		});
		expect(reconcileLastSource(record({ groupName: 'Kirara Fantasia' }), items)).toEqual({
			subgroupId: '615',
			groupName: 'Kirara Fantasia',
		});
		expect(reconcileLastSource(record({ groupName: '已经下线的组' }), items)).toBeNull();
		expect(reconcileLastSource(null, items)).toBeNull();
	});

	it('站点组列表可用时，即使本次没有该组条目也能校正记录', () => {
		const groups = [{ id: '615', name: 'Kirara Fantasia' }];
		expect(reconcileLastSource(record({ subgroupId: '615', groupName: '旧站名' }), [], groups)).toEqual({
			subgroupId: '615',
			groupName: 'Kirara Fantasia',
		});
		expect(reconcileLastSource(record({ groupName: 'Kirara Fantasia' }), [], groups)).toEqual({
			subgroupId: '615',
			groupName: 'Kirara Fantasia',
		});
		// 条目只有组名、缺 id 时不提前返回，继续从站点组列表补 id
		expect(
			reconcileLastSource(
				record({ groupName: 'Kirara Fantasia' }),
				[{ subgroupName: 'Kirara Fantasia' }],
				groups,
			),
		).toEqual({
			subgroupId: '615',
			groupName: 'Kirara Fantasia',
		});
	});
});
