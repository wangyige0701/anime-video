import { describe, expect, it } from 'vitest';
import { PLAYER_STORAGE_SCHEMA, STORAGE_TABLE } from '../../web/src/storage/schema';
import { parseStorageSchema } from '../../web/src/storage/schema-parser';
import type { StorageSchema } from '../../web/src/storage/types';

describe('parseStorageSchema', () => {
	it('解析播放器表结构的主键、索引与持久化标记', () => {
		const parsed = parseStorageSchema(PLAYER_STORAGE_SCHEMA);
		expect(parsed.tables).toHaveLength(4);
		expect(parsed.tableMap.get(STORAGE_TABLE.settings)?.persistent).toBe(true);
		expect(parsed.tableMap.get(STORAGE_TABLE.episode)?.primaryKey).toBe('key');
		expect(parsed.tableMap.get(STORAGE_TABLE.episode)?.indexes).toEqual(['seriesId', 'seasonId']);
		expect(parsed.tableMap.get(STORAGE_TABLE.episode)?.flushDelay).toBe(500);
	});

	it('生成 SQLite 建表与索引语句', () => {
		const parsed = parseStorageSchema(PLAYER_STORAGE_SCHEMA);
		const sql = parsed.sql.join('\n');
		expect(sql).toContain('CREATE TABLE IF NOT EXISTS "episode_state"');
		expect(sql).toContain('"currentTime" REAL');
		expect(sql).toContain('"updatedAt" INTEGER NOT NULL');
		expect(sql).toContain('CREATE INDEX IF NOT EXISTS "idx_episode_state_seriesId"');
		expect(sql).toContain('CREATE INDEX IF NOT EXISTS "idx_episode_state_updatedAt"');
	});

	it('缺少主键、主键非字符串或表名重复时抛错', () => {
		const base: StorageSchema = {
			version: 1,
			tables: [{ name: 'a', columns: [{ name: 'value', type: 'string' }] }],
		};
		expect(() => parseStorageSchema(base)).toThrow('主键');
		expect(() =>
			parseStorageSchema({
				version: 1,
				tables: [{ name: 'a', columns: [{ name: 'id', type: 'number', primary: true }] }],
			}),
		).toThrow('string');
		expect(() =>
			parseStorageSchema({
				version: 1,
				tables: [
					{ name: 'a', columns: [{ name: 'key', type: 'string', primary: true }] },
					{ name: 'a', columns: [{ name: 'key', type: 'string', primary: true }] },
				],
			}),
		).toThrow('重复');
	});

	it('拒绝业务表自定义引擎保留字段', () => {
		expect(() =>
			parseStorageSchema({
				version: 1,
				tables: [{ name: 'a', columns: [{ name: 'updatedAt', type: 'number', primary: true }] }],
			}),
		).toThrow('updatedAt');
	});
});
