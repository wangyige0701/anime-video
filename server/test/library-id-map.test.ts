import { isUndefined } from '@wang-yige/utils';
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import { afterAll, describe, expect, it } from 'vitest';
import { appendIdMap, readIdMap } from '~server/src/library/id-map';
import { idMapFileOf } from '~server/src/library/paths';

const createdRoots: string[] = [];

async function makeRoot(name: string, content?: string) {
	const root = path.join(os.tmpdir(), `anime-video-idmap-${process.pid}-${name}`);
	await fs.rm(root, { recursive: true, force: true });
	await fs.mkdir(path.join(root, '.data'), { recursive: true });
	if (!isUndefined(content)) {
		await fs.writeFile(idMapFileOf(root), content, 'utf-8');
	}
	createdRoots.push(root);
	return root;
}

afterAll(async () => {
	await Promise.all(createdRoots.map((root) => fs.rm(root, { recursive: true, force: true })));
});

describe('库 id 映射合并', () => {
	it('没有任何映射文件时返回 null', async () => {
		const root = await makeRoot('empty');
		expect(await readIdMap([root])).toBeNull();
	});

	it('多库映射取并集，generatedAt 取最新', async () => {
		const first = await makeRoot(
			'a',
			JSON.stringify({
				generatedAt: '2026-12-06T19:00:00.000Z',
				series: { s1: 'n1' },
				seasons: { a1: 'b1' },
				episodes: {},
			}),
		);
		const second = await makeRoot(
			'b',
			JSON.stringify({
				generatedAt: '2026-12-06T20:00:00.000Z',
				series: { s2: 'n2' },
				seasons: {},
				episodes: { e1: 'e2' },
			}),
		);
		const merged = await readIdMap([first, second]);
		expect(merged?.generatedAt).toBe('2026-12-06T20:00:00.000Z');
		expect(merged?.series).toEqual({ s1: 'n1', s2: 'n2' });
		expect(merged?.seasons).toEqual({ a1: 'b1' });
		expect(merged?.episodes).toEqual({ e1: 'e2' });
	});

	it('损坏的映射文件跳过，其余库仍可用', async () => {
		const broken = await makeRoot('broken', '{ not json');
		const healthy = await makeRoot(
			'healthy',
			JSON.stringify({ generatedAt: '2026-12-06T19:00:00.000Z', series: { s: 'n' }, seasons: {}, episodes: {} }),
		);
		const merged = await readIdMap([broken, healthy]);
		expect(merged?.series).toEqual({ s: 'n' });
	});
});

describe('追加 id 映射（换源）', () => {
	it('没有映射文件时按「只有本次」新建', async () => {
		const root = await makeRoot('append-new');
		const merged = await appendIdMap(root, { episodes: { old: 'new' } });
		expect(merged.episodes).toEqual({ old: 'new' });
		expect(merged.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
		// 落盘内容与返回值一致：前端读的是文件，不是这次的内存对象
		expect(JSON.parse(await fs.readFile(idMapFileOf(root), 'utf-8'))).toEqual(merged);
	});

	it('多次追加是合并而不是覆盖：迁移出的映射不能丢', async () => {
		const root = await makeRoot(
			'append-merge',
			JSON.stringify({
				generatedAt: '2026-12-06T19:00:00.000Z',
				series: { s: 'n' },
				seasons: { a: 'b' },
				episodes: { e1: 'e2' },
			}),
		);
		const first = await appendIdMap(root, { episodes: { e2: 'e3' } });
		const second = await appendIdMap(root, { episodes: { e3: 'e4' } });
		expect(second.series).toEqual({ s: 'n' });
		expect(second.seasons).toEqual({ a: 'b' });
		expect(second.episodes).toEqual({ e1: 'e2', e2: 'e3', e3: 'e4' });
		// 严格递增：同一毫秒内连续换源时，前端才不会把第二次的映射当成「已应用」
		expect(second.generatedAt > first.generatedAt).toBe(true);
	});

	it('历史文件损坏时按「只有本次」重建，不因为旧文件坏掉就拒绝换源', async () => {
		const root = await makeRoot('append-broken', '{ not json');
		const merged = await appendIdMap(root, { episodes: { old: 'new' } });
		expect(merged.series).toEqual({});
		expect(merged.episodes).toEqual({ old: 'new' });
	});

	it('连续的 generatedAt 严格递增，即使同一毫秒内追加两次', async () => {
		const root = await makeRoot('append-monotonic');
		const values: string[] = [];
		for (let index = 0; index < 3; index++) {
			values.push((await appendIdMap(root, { episodes: { [`id-${index}`]: `next-${index}` } })).generatedAt);
		}
		for (let index = 1; index < values.length; index++) {
			expect(values[index]! > values[index - 1]!).toBe(true);
		}
	});
});
