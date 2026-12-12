import { describe, expect, it } from 'vitest';
import type { ImagePruneScan } from '~types/videos';
import { applyPruneResult } from '@/utils/imagePrune';

/**
 * 清理结束后的清单回填。
 *
 * 界面的摘要在删除后要同时改三处数字（清单、总数、可释放体积）。只摘清单会让摘要
 * 说出「共 20 张，全部都有引用」这种与磁盘不符的结论，所以规则收在纯函数里锁住。
 */
function scanOf(items: ImagePruneScan['items']): ImagePruneScan {
	return {
		scannedAt: 0,
		total: items.length + 4,
		referenced: 4,
		unusedBytes: items.filter((item) => !item.protected).reduce((sum, item) => sum + item.size, 0),
		items,
	};
}

const item = (name: string, size: number, isProtected = false, seriesId = 's1') => ({
	seriesId,
	seriesTitle: `${seriesId} 的标题`,
	name: `.img/${name}`,
	size,
	modifiedAt: 0,
	protected: isProtected,
});

const removed = (name: string, seriesId = 's1') => ({ seriesId, name: `.img/${name}` });

describe('applyPruneResult', () => {
	it('全部删掉：清单清空、总数减去删除数、可释放体积归零', () => {
		const scan = scanOf([item('a.jpg', 100), item('b.jpg', 200)]);
		const next = applyPruneResult(scan, [removed('a.jpg'), removed('b.jpg')]);

		expect(next.items).toEqual([]);
		// 6 张 = 4 张被引用 + 2 张零引用；删掉 2 张后 total 跟着减
		expect(next.total).toBe(4);
		expect(next.unusedBytes).toBe(0);
		// 引用数不动：删的是零引用文件
		expect(next.referenced).toBe(4);
	});

	it('部分删掉：剩下的保留，体积按剩余的可删项重算', () => {
		const scan = scanOf([item('a.jpg', 100), item('b.jpg', 200), item('new.jpg', 300, true)]);
		const next = applyPruneResult(scan, [removed('a.jpg')]);

		expect(next.items.map((entry) => entry.name)).toEqual(['.img/b.jpg', '.img/new.jpg']);
		expect(next.total).toBe(6);
		// `protected` 从未计入可释放体积，重算时也不能算进去
		expect(next.unusedBytes).toBe(200);
	});

	it('同名文件只在被删的那个系列里消失', () => {
		const scan = scanOf([
			item('cover.jpg', 100, false, 's1'),
			item('cover.jpg', 200, false, 's2'),
			item('other.jpg', 300, false, 's2'),
		]);
		const next = applyPruneResult(scan, [removed('cover.jpg', 's1')]);

		expect(next.items.map((entry) => `${entry.seriesId}:${entry.name}`)).toEqual([
			's2:.img/cover.jpg',
			's2:.img/other.jpg',
		]);
		// 只删了 1 个，total 也只减 1
		expect(next.total).toBe(6);
		expect(next.unusedBytes).toBe(500);
	});

	it('重复或不在清单里的项不重复扣减总数', () => {
		const scan = scanOf([item('a.jpg', 100)]);
		const next = applyPruneResult(scan, [removed('a.jpg'), removed('a.jpg'), removed('gone.jpg')]);

		expect(next.total).toBe(4);
		expect(next.items).toEqual([]);
	});
});
