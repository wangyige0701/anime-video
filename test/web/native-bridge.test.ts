import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	callNative,
	getNativeBridge,
	isNativeDatabaseSupported,
	type NativeShellBridge,
} from '../../web/src/native/bridge';
import { parseStorageSchema } from '../../web/src/storage/schema-parser';
import { PLAYER_STORAGE_SCHEMA, STORAGE_TABLE } from '../../web/src/storage/schema';
import { NativeSqliteStorageEngine } from '../../web/src/storage/engines/native-sqlite';

type Call = {
	kind: 'exec' | 'query';
	payload: { sql?: string; args?: unknown[]; statements?: { sql: string; args?: unknown[] }[] };
};

/**
 * 桥桩：记录每一次跨桥调用，`rows` 由用例预设。
 *
 * 真实桥是同步返回字符串，这里保持一致——异步化会掩盖引擎里本该同步处理的错误。
 */
function createBridgeStub(
	options: {
		rows?: Record<string, unknown>[];
		ok?: boolean;
		rowsFor?: (payload: { sql?: string }) => Record<string, unknown>[];
	} = {},
) {
	const calls: Call[] = [];
	let rows = options.rows ?? [];
	const bridge = {
		dbExec(payload: string) {
			calls.push({ kind: 'exec', payload: JSON.parse(payload) });
			return JSON.stringify({ ok: options.ok ?? true });
		},
		dbQuery(payload: string) {
			const parsed = JSON.parse(payload);
			calls.push({ kind: 'query', payload: parsed });
			return JSON.stringify({ ok: options.ok ?? true, rows: options.rowsFor ? options.rowsFor(parsed) : rows });
		},
	};
	return {
		bridge,
		calls,
		setRows(next: Record<string, unknown>[]) {
			rows = next;
		},
	};
}

function stubWindow(bridge: NativeShellBridge | undefined) {
	vi.stubGlobal('window', bridge ? { __APP_NATIVE__: bridge } : {});
}

const schema = parseStorageSchema(PLAYER_STORAGE_SCHEMA);

function createEngine(options: { rows?: Record<string, unknown>[]; ok?: boolean } = {}) {
	const stub = createBridgeStub(options);
	// 引擎每次调用都会重新取桥，所以只需在调用前把 window 挂上
	stubWindow({
		platform: () => 'android',
		appVersion: () => '1.0.0',
		keepScreenOn: () => '{"ok":true}',
		saveImage: () => '{"ok":true}',
		dbExec: stub.bridge.dbExec,
		dbQuery: stub.bridge.dbQuery,
	} as NativeShellBridge);
	return { stub, engine: new NativeSqliteStorageEngine() };
}

afterEach(() => {
	vi.unstubAllGlobals();
	vi.resetModules();
});

describe('原生桥判定', () => {
	it('浏览器里没有桥', () => {
		expect(getNativeBridge()).toBeNull();
		expect(isNativeDatabaseSupported()).toBe(false);
		expect(callNative(() => '{"ok":true}')).toBeNull();
	});

	it('桥存在时能读到数据库能力', () => {
		stubWindow({
			platform: () => 'android',
			appVersion: () => '1.0.0',
			keepScreenOn: () => '{"ok":true}',
			saveImage: () => '{"ok":true}',
			dbExec: createBridgeStub().bridge.dbExec,
			dbQuery: createBridgeStub().bridge.dbQuery,
		} as NativeShellBridge);
		expect(isNativeDatabaseSupported()).toBe(true);
		expect(getNativeBridge()).not.toBeNull();
	});

	it('桥返回非 JSON 时按不可用处理', () => {
		stubWindow({
			platform: () => 'android',
			appVersion: () => '1.0.0',
			keepScreenOn: () => 'not-json',
			saveImage: () => '',
			dbExec: createBridgeStub().bridge.dbExec,
			dbQuery: createBridgeStub().bridge.dbQuery,
		} as NativeShellBridge);
		expect(callNative((bridge) => bridge.keepScreenOn(true))).toBeNull();
	});

	it('桥方法抛异常时不向外抛', () => {
		stubWindow({
			platform: () => 'android',
			appVersion: () => '1.0.0',
			keepScreenOn: () => {
				throw new Error('boom');
			},
			saveImage: () => '',
			dbExec: createBridgeStub().bridge.dbExec,
			dbQuery: createBridgeStub().bridge.dbQuery,
		} as NativeShellBridge);
		expect(callNative((bridge) => bridge.keepScreenOn(true))).toBeNull();
	});

	it('配对回写、切回连接页与服务端信息桥方法按原样传参并解析结果', () => {
		const updateToken = vi.fn((token: string) => JSON.stringify({ ok: token === 'fresh-token' }));
		const openConnect = vi.fn(() => '{"ok":true}');
		const serverInfo = vi.fn(
			() => '{"ok":true,"host":"192.168.1.20","webPort":47823,"apiPort":47824,"secure":true}',
		);
		stubWindow({
			platform: () => 'android',
			appVersion: () => '1.0.0',
			keepScreenOn: () => '{"ok":true}',
			saveImage: () => '{"ok":true}',
			updateToken,
			openConnect,
			serverInfo,
		} as NativeShellBridge);

		expect(callNative((bridge) => bridge.updateToken?.('fresh-token') ?? '')).toEqual({ ok: true });
		expect(updateToken).toHaveBeenCalledWith('fresh-token');
		expect(callNative((bridge) => bridge.openConnect?.() ?? '')).toEqual({ ok: true });
		expect(callNative((bridge) => bridge.serverInfo?.() ?? '')).toMatchObject({
			ok: true,
			host: '192.168.1.20',
			webPort: 47823,
			apiPort: 47824,
			secure: true,
		});
	});

	it('配对回写失败时保留壳返回的原因', () => {
		stubWindow({
			platform: () => 'android',
			appVersion: () => '1.0.0',
			keepScreenOn: () => '{"ok":true}',
			saveImage: () => '{"ok":true}',
			updateToken: () => '{"ok":false,"message":"无法保存配对凭据"}',
		} as NativeShellBridge);

		expect(callNative((bridge) => bridge.updateToken?.('fresh-token') ?? '')).toEqual({
			ok: false,
			message: '无法保存配对凭据',
		});
	});
});

describe('原生 SQLite 引擎', () => {
	it('open 执行 schema 生成的全部 DDL，并在列信息为空时不补列', async () => {
		const { stub, engine } = createEngine();
		await engine.open(schema);

		const execCalls = stub.calls.filter((call) => call.kind === 'exec');
		expect(execCalls).toHaveLength(1);
		const statements = execCalls[0]!.payload.statements ?? [];
		// 每张表各有一条 CREATE TABLE，加上索引语句
		expect(statements.filter((item) => item.sql.startsWith('CREATE TABLE'))).toHaveLength(7);
		expect(statements.some((item) => item.sql.includes('CREATE TABLE IF NOT EXISTS "episode_state"'))).toBe(true);
		expect(statements.some((item) => item.sql.includes('CREATE TABLE IF NOT EXISTS "collect_state"'))).toBe(true);
		// 每张表查一次列信息；桩没返回行时跳过补列，不把已有列都当成缺列
		expect(stub.calls.filter((call) => call.kind === 'query')).toHaveLength(7);
		expect(statements.some((item) => item.sql.startsWith('ALTER TABLE'))).toBe(false);
	});

	it('旧库缺列时用 ALTER TABLE 补列，已有列不动', async () => {
		const tableColumns = new Map(
			schema.tables.map((table) => [table.name, table.columns.map((column) => column.name)]),
		);
		const stub = createBridgeStub({
			rowsFor: (payload) => {
				const table = /PRAGMA table_info\("(.+)"\)/.exec(payload.sql ?? '')?.[1];
				const existing = table ? (tableColumns.get(table) ?? []) : [];
				return existing
					.filter((name) => !(table === STORAGE_TABLE.bangumiSearch && name === 'alignHint'))
					.map((name) => ({ name }));
			},
		});
		stubWindow({
			platform: () => 'android',
			appVersion: () => '1.0.0',
			keepScreenOn: () => '{"ok":true}',
			saveImage: () => '{"ok":true}',
			dbExec: stub.bridge.dbExec,
			dbQuery: stub.bridge.dbQuery,
		} as NativeShellBridge);
		const engine = new NativeSqliteStorageEngine();
		await engine.open(schema);

		const alters = stub.calls
			.filter((call) => call.kind === 'exec')
			.flatMap((call) => call.payload.statements ?? [])
			.filter((item) => item.sql.startsWith('ALTER TABLE'));
		expect(alters).toEqual([
			{ sql: 'ALTER TABLE "bangumi_search" ADD COLUMN "alignHint" TEXT NOT NULL DEFAULT \'\';' },
		]);
	});

	it('写入用 INSERT OR REPLACE 并补 updatedAt', async () => {
		const { stub, engine } = createEngine();
		await engine.open(schema);
		stub.calls.length = 0;

		await engine.set(STORAGE_TABLE.settings, { key: 'player', value: { volume: 60 }, updatedAt: 1700000000000 });

		const statement = stub.calls[0]!.payload.statements![0]!;
		expect(statement.sql).toContain('INSERT OR REPLACE INTO "settings"');
		expect(statement.sql).toContain('"updatedAt"');
		// 主键之后跟 value，最后是 updatedAt，顺序必须与列名一致
		expect(statement.args).toEqual(['player', '{"volume":60}', 1700000000000]);
	});

	it('布尔与数字按 SQLite 类型编码', async () => {
		const { stub, engine } = createEngine();
		await engine.open(schema);
		stub.calls.length = 0;

		await engine.set(STORAGE_TABLE.episode, {
			key: 'e1',
			seriesId: 's1',
			seasonId: 's2',
			episodeId: 'e1',
			currentTime: 12.5,
			updatedAt: 1,
		});

		const args = stub.calls[0]!.payload.statements![0]!.args!;
		expect(args).toEqual(['e1', 's1', 's2', 'e1', 12.5, 1]);
	});

	it('读取时把 JSON 列还原成对象', async () => {
		const { stub, engine } = createEngine({
			rows: [{ key: 'player', value: '{"volume":60}', updatedAt: 9 }],
		});
		await engine.open(schema);
		stub.calls.length = 0;

		const row = await engine.get<{ key: string; value: unknown }>(STORAGE_TABLE.settings, 'player');
		expect(row?.value).toEqual({ volume: 60 });
		expect(stub.calls[0]!.payload).toEqual({ sql: 'SELECT * FROM "settings" WHERE "key" = ?', args: ['player'] });
	});

	it('没有命中行时返回 undefined', async () => {
		const { stub, engine } = createEngine({ rows: [] });
		await engine.open(schema);
		expect(await engine.get(STORAGE_TABLE.settings, 'missing')).toBeUndefined();
	});

	it('批量删除用 IN 占位符一次发出', async () => {
		const { stub, engine } = createEngine();
		await engine.open(schema);
		stub.calls.length = 0;

		await engine.deleteMany(STORAGE_TABLE.episode, ['a', 'b', 'c']);

		const statement = stub.calls[0]!.payload.statements![0]!;
		expect(statement.sql).toBe('DELETE FROM "episode_state" WHERE "key" IN (?, ?, ?)');
		expect(statement.args).toEqual(['a', 'b', 'c']);
	});

	it('桥返回失败时抛错，交给上层重试或回退', async () => {
		const { stub, engine } = createEngine({ ok: false });
		await expect(engine.open(schema)).rejects.toThrow('原生 SQLite 写入失败');
	});

	it('未定义的表直接报错，不把错误带到桥里', async () => {
		const { stub, engine } = createEngine();
		await engine.open(schema);
		await expect(engine.list('unknown_table')).rejects.toThrow('未定义的表');
	});
});

describe('剪贴板走原生桥', () => {
	class FakeFileReader {
		result: string | null = null;
		onload: (() => void) | null = null;
		onerror: (() => void) | null = null;
		readAsDataURL() {
			this.result = 'data:image/png;base64,QUJD';
			this.onload?.();
		}
	}

	it('壳存在时把 base64 交给原生并成功返回', async () => {
		const saveImage = vi.fn(() => '{"ok":true}');
		stubWindow({
			platform: () => 'android',
			appVersion: () => '1.0.0',
			saveImage,
			keepScreenOn: () => '{"ok":true}',
			dbExec: createBridgeStub().bridge.dbExec,
			dbQuery: createBridgeStub().bridge.dbQuery,
		} as NativeShellBridge);
		vi.stubGlobal('FileReader', FakeFileReader);
		const { playerClipboard } = await import('../../web/src/player/platform/clipboard');

		await playerClipboard.writeImage(new Blob([new Uint8Array([65, 66, 67])], { type: 'image/png' }));

		// dataURL 前缀必须剥掉，桥侧只接受纯编码内容
		expect(saveImage).toHaveBeenCalledWith('QUJD');
	});

	it('原生写入失败时退回浏览器 API', async () => {
		const write = vi.fn().mockResolvedValue(void 0);
		stubWindow({
			platform: () => 'android',
			appVersion: () => '1.0.0',
			saveImage: () => '{"ok":false,"message":"no permission"}',
			keepScreenOn: () => '{"ok":true}',
			dbExec: createBridgeStub().bridge.dbExec,
			dbQuery: createBridgeStub().bridge.dbQuery,
		} as NativeShellBridge);
		vi.stubGlobal('FileReader', FakeFileReader);
		vi.stubGlobal(
			'ClipboardItem',
			class {
				constructor(public items: Record<string, Blob>) {}
			},
		);
		vi.stubGlobal('navigator', { clipboard: { write } });
		const { playerClipboard } = await import('../../web/src/player/platform/clipboard');

		await playerClipboard.writeImage(new Blob([new Uint8Array([65])], { type: 'image/png' }));
		expect(write).toHaveBeenCalledTimes(1);
	});
});

describe('屏幕常亮走原生桥', () => {
	it('桥可用时不再申请 Wake Lock', async () => {
		const keepScreenOn = vi.fn(() => '{"ok":true}');
		const request = vi.fn();
		stubWindow({
			platform: () => 'android',
			appVersion: () => '1.0.0',
			saveImage: () => '{"ok":true}',
			keepScreenOn,
			dbExec: createBridgeStub().bridge.dbExec,
			dbQuery: createBridgeStub().bridge.dbQuery,
		} as NativeShellBridge);
		vi.stubGlobal('document', { hidden: false, addEventListener() {}, removeEventListener() {} });
		vi.stubGlobal('navigator', { wakeLock: { request } });

		const { playerLifecycle } = await import('../../web/src/player/platform/lifecycle');
		await playerLifecycle.keepAwake(true);

		expect(keepScreenOn).toHaveBeenCalledWith(true);
		expect(request).not.toHaveBeenCalled();
		expect(playerLifecycle.isAwakeKept()).toBe(true);

		await playerLifecycle.keepAwake(false);
		expect(keepScreenOn).toHaveBeenLastCalledWith(false);
		expect(playerLifecycle.isAwakeKept()).toBe(false);
	});

	it('桥拒绝时退回 Wake Lock', async () => {
		const request = vi.fn().mockResolvedValue({
			released: false,
			release: vi.fn().mockResolvedValue(void 0),
			addEventListener: vi.fn(),
		});
		stubWindow({
			platform: () => 'android',
			appVersion: () => '1.0.0',
			saveImage: () => '{"ok":true}',
			keepScreenOn: () => '{"ok":false}',
			dbExec: createBridgeStub().bridge.dbExec,
			dbQuery: createBridgeStub().bridge.dbQuery,
		} as NativeShellBridge);
		vi.stubGlobal('document', { hidden: false, addEventListener() {}, removeEventListener() {} });
		vi.stubGlobal('navigator', { wakeLock: { request } });

		const { playerLifecycle } = await import('../../web/src/player/platform/lifecycle');
		await playerLifecycle.keepAwake(true);

		expect(request).toHaveBeenCalledWith('screen');
		expect(playerLifecycle.isAwakeKept()).toBe(true);
		await playerLifecycle.keepAwake(false);
	});
});
