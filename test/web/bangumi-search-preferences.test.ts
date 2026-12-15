import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StorageDatabase } from '../../web/src/storage/database';
import { LocalStorageStorageEngine } from '../../web/src/storage/engines/local-storage';
import { setStorageDatabase } from '../../web/src/storage';
import { PLAYER_STORAGE_SCHEMA, STORAGE_TABLE } from '../../web/src/storage/schema';
import type { StorageRow } from '../../web/src/storage/types';
import {
	readBangumiSearchPreferences,
	saveBangumiSearchPreferences,
} from '../../web/src/utils/bangumiSearchPreferences';

/** 测试里不防抖，写入立刻可读 */
const TEST_SCHEMA = {
	...PLAYER_STORAGE_SCHEMA,
	tables: PLAYER_STORAGE_SCHEMA.tables.map((table) => ({ ...table, flushDelay: 0 })),
};

const defaults = {
	searchPages: 1,
	memberKeywords: [],
	customKeywords: [],
	matchHint: '',
	alignHint: '',
};

let database: StorageDatabase;

beforeEach(() => {
	const data = new Map<string, string>();
	vi.stubGlobal('localStorage', {
		getItem: (key: string) => data.get(key) ?? null,
		setItem: (key: string, value: string) => {
			data.set(key, value);
		},
		removeItem: (key: string) => {
			data.delete(key);
		},
	});
	database = new StorageDatabase(new LocalStorageStorageEngine({ prefix: 'bangumi:' }), TEST_SCHEMA);
	setStorageDatabase(database);
});

afterEach(() => {
	setStorageDatabase(null);
	vi.unstubAllGlobals();
});

/** 直接写表，模拟旧版本或被人工改坏的落盘内容 */
async function writeRaw(row: StorageRow) {
	await database.table<StorageRow>(STORAGE_TABLE.bangumiSearch).set(row);
}

describe('Bangumi 检索偏好（表存储）', () => {
	it('系列页与季页各存一份，即使季归属同一个系列', async () => {
		await saveBangumiSearchPreferences(
			{ kind: 'series', id: 's1' },
			{
				searchPages: 3,
				memberKeywords: ['续作'],
				customKeywords: ['剧场版'],
				matchHint: '第二季',
				alignHint: '第 5 个文件合并了第 5、6 集',
			},
		);
		await saveBangumiSearchPreferences(
			{ kind: 'season', id: 's1' },
			{
				searchPages: 5,
				memberKeywords: [],
				customKeywords: ['OVA'],
				matchHint: '只这一季',
				alignHint: 'SP 是官方第 3 话的特别篇',
			},
		);

		expect(await readBangumiSearchPreferences({ kind: 'series', id: 's1' })).toEqual({
			searchPages: 3,
			memberKeywords: ['续作'],
			customKeywords: ['剧场版'],
			matchHint: '第二季',
			alignHint: '第 5 个文件合并了第 5、6 集',
		});
		expect(await readBangumiSearchPreferences({ kind: 'season', id: 's1' })).toEqual({
			searchPages: 5,
			memberKeywords: [],
			customKeywords: ['OVA'],
			matchHint: '只这一季',
			alignHint: 'SP 是官方第 3 话的特别篇',
		});
	});

	it('不同系列、不同季互不影响，没有记录时给默认值', async () => {
		await saveBangumiSearchPreferences(
			{ kind: 'series', id: 's1' },
			{ searchPages: 4, memberKeywords: [], customKeywords: [], matchHint: '', alignHint: '' },
		);
		expect(await readBangumiSearchPreferences({ kind: 'series', id: 's2' })).toEqual(defaults);
		expect(await readBangumiSearchPreferences({ kind: 'season', id: 'season-1' })).toEqual(defaults);
	});

	it('季级写入的成员关键词被丢弃：季级检索接口不接受它', async () => {
		await saveBangumiSearchPreferences(
			{ kind: 'season', id: 'season-1' },
			{ searchPages: 2, memberKeywords: ['第二季'], customKeywords: [], matchHint: '', alignHint: '' },
		);
		const row = await database.table<StorageRow>(STORAGE_TABLE.bangumiSearch).get('season:season-1');
		expect(row?.memberKeywords).toEqual([]);
		expect((await readBangumiSearchPreferences({ kind: 'season', id: 'season-1' })).memberKeywords).toEqual([]);
	});

	it('落盘内容损坏或越界时回退安全值', async () => {
		await writeRaw({
			key: 'series:broken',
			kind: 'series',
			scopeId: 'broken',
			searchPages: 99,
			memberKeywords: false,
			customKeywords: [1],
			matchHint: 3,
			alignHint: false,
		});
		expect(await readBangumiSearchPreferences({ kind: 'series', id: 'broken' })).toEqual(defaults);
	});

	it('旧行没有 alignHint 列时按未填写处理', async () => {
		await writeRaw({
			key: 'series:legacy',
			kind: 'series',
			scopeId: 'legacy',
			searchPages: 2,
			memberKeywords: [],
			customKeywords: [],
			matchHint: '旧说明',
		});
		expect(await readBangumiSearchPreferences({ kind: 'series', id: 'legacy' })).toEqual({
			...defaults,
			searchPages: 2,
			matchHint: '旧说明',
		});
	});
});
