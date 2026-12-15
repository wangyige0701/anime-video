import { describe, expect, it } from 'vitest';
import { PLAYER_STORAGE_SCHEMA, STORAGE_TABLE } from '../../web/src/storage/schema';
import { buildAddColumnSql, parseStorageSchema } from '../../web/src/storage/schema-parser';
import type { StorageSchema } from '../../web/src/storage/types';

describe('parseStorageSchema', () => {
	it('解析播放器表结构的主键、索引与持久化标记', () => {
		const parsed = parseStorageSchema(PLAYER_STORAGE_SCHEMA);
		expect(parsed.tables).toHaveLength(7);
		expect(parsed.tableMap.get(STORAGE_TABLE.settings)?.persistent).toBe(true);
		expect(parsed.tableMap.get(STORAGE_TABLE.episode)?.primaryKey).toBe('key');
		expect(parsed.tableMap.get(STORAGE_TABLE.episode)?.indexes).toEqual(['seriesId', 'seasonId']);
		expect(parsed.tableMap.get(STORAGE_TABLE.episode)?.flushDelay).toBe(500);
	});

	it('Bangumi 检索偏好按范围分行存储，且不参与容量淘汰', () => {
		const parsed = parseStorageSchema(PLAYER_STORAGE_SCHEMA);
		expect(parsed.tableMap.get(STORAGE_TABLE.bangumiSearch)?.persistent).toBe(true);
		expect(parsed.tableMap.get(STORAGE_TABLE.bangumiSearch)?.columns.map((column) => column.name)).toEqual([
			'key',
			'kind',
			'scopeId',
			'searchPages',
			'memberKeywords',
			'customKeywords',
			'matchHint',
			'alignHint',
		]);
	});

	it('收藏表持久化并带手动顺序字段，历史表按浏览时间排序', () => {
		const parsed = parseStorageSchema(PLAYER_STORAGE_SCHEMA);
		expect(parsed.tableMap.get(STORAGE_TABLE.collect)?.persistent).toBe(true);
		expect(parsed.tableMap.get(STORAGE_TABLE.collect)?.columns.map((column) => column.name)).toEqual([
			'key',
			'seriesId',
			'position',
		]);
		expect(parsed.tableMap.get(STORAGE_TABLE.history)?.persistent).toBe(false);
		expect(parsed.tableMap.get(STORAGE_TABLE.history)?.columns.map((column) => column.name)).toEqual([
			'key',
			'seriesId',
			'viewedAt',
		]);
	});

	it('库版本号大于 1：新增对象仓库必须靠升级回调创建', () => {
		expect(PLAYER_STORAGE_SCHEMA.version).toBeGreaterThan(1);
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

	it('给老表补列的 ALTER 语句带类型与非空默认值', () => {
		const parsed = parseStorageSchema(PLAYER_STORAGE_SCHEMA);
		const table = parsed.tableMap.get(STORAGE_TABLE.bangumiSearch)!;
		const alignHint = table.columns.find((column) => column.name === 'alignHint')!;
		expect(buildAddColumnSql(table.name, alignHint)).toBe(
			'ALTER TABLE "bangumi_search" ADD COLUMN "alignHint" TEXT NOT NULL DEFAULT \'\';',
		);
		// 可选列不加非空约束：老行补出来就是 NULL，读端按未设置处理
		expect(
			buildAddColumnSql('season_state', {
				name: 'subtitleTrack',
				type: 'number',
				primary: false,
				index: false,
				optional: true,
			}),
		).toBe('ALTER TABLE "season_state" ADD COLUMN "subtitleTrack" REAL;');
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
