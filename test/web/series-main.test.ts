import { describe, expect, it } from 'vitest';
import { buildMemberToMain, mainSeriesIdOf } from '@/utils/seriesMain';

/**
 * 合并关系反查。
 *
 * 首页按系列视图与季详情页的播放记录都靠它把「成员系列」折到主系列；
 * 口径错一条就会让同一集在两处各存一份进度，或让「返回主系列」指向列表里看不到的页面。
 */

const list = [
	{ id: 'main-a', mergedIds: ['member-1', 'member-2'] },
	{ id: 'main-b', mergedIds: ['member-3'] },
	{ id: 'standalone' },
	{ id: 'member-1', mergedIds: [] },
];

describe('buildMemberToMain', () => {
	it('把每个成员折到声明它的主系列', () => {
		const map = buildMemberToMain(list);
		expect(map.get('member-1')).toBe('main-a');
		expect(map.get('member-2')).toBe('main-a');
		expect(map.get('member-3')).toBe('main-b');
	});

	it('主系列与无合并的系列不产生映射', () => {
		const map = buildMemberToMain(list);
		expect(map.has('main-a')).toBe(false);
		expect(map.has('main-b')).toBe(false);
		expect(map.has('standalone')).toBe(false);
	});

	it('忽略自引用：mergedIds 里写了自己不算成员', () => {
		const map = buildMemberToMain([{ id: 'self', mergedIds: ['self'] }]);
		expect(map.has('self')).toBe(false);
	});
});

describe('mainSeriesIdOf', () => {
	it('成员返回主系列，主系列与独立系列原样返回', () => {
		expect(mainSeriesIdOf(list, 'member-1')).toBe('main-a');
		expect(mainSeriesIdOf(list, 'main-a')).toBe('main-a');
		expect(mainSeriesIdOf(list, 'standalone')).toBe('standalone');
	});

	it('成员不在列表里（合并已解除或列表未加载）时原样返回', () => {
		expect(mainSeriesIdOf(list, 'gone')).toBe('gone');
		expect(mainSeriesIdOf([], 'anything')).toBe('anything');
	});
});
