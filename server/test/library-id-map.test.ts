import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import { afterAll, describe, expect, it } from 'vitest';
import { readIdMap } from '~server/src/library/id-map';
import { idMapFileOf } from '~server/src/library/paths';

const createdRoots: string[] = [];

async function makeRoot(name: string, content?: string) {
	const root = path.join(os.tmpdir(), `anime-video-idmap-${process.pid}-${name}`);
	await fs.rm(root, { recursive: true, force: true });
	await fs.mkdir(path.join(root, '.data'), { recursive: true });
	if (content !== undefined) {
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
