import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Episode } from '~server/data/episode';
import type { Season } from '~server/data/season';

interface ScanHarness {
	started: string[];
	seasons: Season[];
	release(name: string): void;
	waitStartedCount(count: number): Promise<void>;
	waitStarted(name: string): Promise<void>;
}

/**
 * 用最小季对象驱动真实的自动集扫描队列：扫描只读目录、季配置和保存入口，
 * 季配置 Promise 充当闸门，便于确定地占满并发名额并观察下一个启动的扫描。
 */
function createHarness(directory: string, names: string[]): ScanHarness {
	const started: string[] = [];
	const gates = new Map<string, () => void>();
	const startedSignals = new Map<string, () => void>();
	const countWaiters: Array<{ count: number; resolve: () => void }> = [];
	const seasons = names.map((name) => {
		let release!: () => void;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		gates.set(name, release);
		const season = {
			getDirectory: () => directory,
			getConfig: async () => {
				started.push(name);
				startedSignals.get(name)?.();
				for (const waiter of countWaiters.splice(0)) {
					if (started.length >= waiter.count) {
						waiter.resolve();
					} else {
						countWaiters.push(waiter);
					}
				}
				await gate;
				return { episodes: [], slots: [] };
			},
			getSeries: () => ({ waitDataSave: async () => {} }),
		};
		return season as unknown as Season;
	});
	return {
		started,
		seasons,
		release: (name) => {
			gates.get(name)!();
		},
		waitStartedCount: (count) => {
			if (started.length >= count) {
				return Promise.resolve();
			}
			return new Promise<void>((resolve) => {
				countWaiters.push({ count, resolve });
			});
		},
		waitStarted: (name) => {
			if (started.includes(name)) {
				return Promise.resolve();
			}
			return new Promise<void>((resolve) => {
				startedSignals.set(name, resolve);
			});
		},
	};
}

describe('Automatic episode scan priority', () => {
	it('Should move a queued season scan to the front when prioritized', async () => {
		const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'anime-scan-priority-'));
		const harness = createHarness(directory, ['s1', 's2', 's3', 's4', 's5', 's6']);
		const [s1, s2, s3, s4, s5, s6] = harness.seasons as [Season, Season, Season, Season, Season, Season];
		// 4 个任务占满并发后，普通排队的 s5、s6 按 FIFO；提权 s6 后它应插到 s5 之前。
		const active = [s1, s2, s3, s4].map((season) => Episode.queueAutomaticScan(season));
		await harness.waitStartedCount(4);
		const pending = [Episode.queueAutomaticScan(s5), Episode.queueAutomaticScan(s6)];
		Episode.prioritizeAutomaticScan(s6);
		harness.release('s1');
		try {
			await harness.waitStarted('s6');
			// 前 4 个并发任务同时启动，先后顺序不固定；关键是第 5 个启动的是被提权的 s6。
			const started = [...harness.started];
			expect(started.slice(0, 4).sort()).toEqual(['s1', 's2', 's3', 's4']);
			expect(started[4]).toBe('s6');
			expect(started).not.toContain('s5');
		} finally {
			for (const name of ['s1', 's2', 's3', 's4', 's5', 's6']) {
				harness.release(name);
			}
			await Promise.allSettled([...active, ...pending]);
			await fs.rm(directory, { recursive: true, force: true });
		}
	});

	it('Should prioritize a season whose scan has not entered the queue yet', async () => {
		const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'anime-scan-priority-'));
		const harness = createHarness(directory, ['a1', 'a2', 'a3', 'a4', 'a5', 'a6']);
		const [a1, a2, a3, a4, a5, a6] = harness.seasons as [Season, Season, Season, Season, Season, Season];
		const active = [a1, a2, a3, a4].map((season) => Episode.queueAutomaticScan(season));
		await harness.waitStartedCount(4);
		const pending5 = Episode.queueAutomaticScan(a5);
		// a6 的季配置尚未解析完成、还没调用 queueAutomaticScan：提前提权应在入队时直接排到队首。
		Episode.prioritizeAutomaticScan(a6);
		const pending6 = Episode.queueAutomaticScan(a6);
		harness.release('a1');
		try {
			await harness.waitStarted('a6');
			const started = [...harness.started];
			expect(started.slice(0, 4).sort()).toEqual(['a1', 'a2', 'a3', 'a4']);
			expect(started[4]).toBe('a6');
			expect(started).not.toContain('a5');
		} finally {
			for (const name of ['a1', 'a2', 'a3', 'a4', 'a5', 'a6']) {
				harness.release(name);
			}
			await Promise.allSettled([...active, pending5, pending6]);
			await fs.rm(directory, { recursive: true, force: true });
		}
	});
});
