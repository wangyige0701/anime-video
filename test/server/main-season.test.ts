import { describe, expect, it } from 'vitest';
import { isUndefined } from '@wang-yige/utils';
import { hasSeasonDate, hasSeasonProfile, isSeasonTitleSet } from '~shared/season-profile';
import {
	findMainSeason,
	mainSeasonSourceOf,
	pickSeriesDate,
	pickSeriesDescription,
	pickSeriesStatus,
	pickSeriesTitle,
	pickSeriesTypes,
} from '~server/data/main-season';

/**
 * 主季投影：系列展示字段的来源解析。
 *
 * 这些用例只覆盖纯规则，不涉及库文件与实例缓存；缓存失效由数据层统一在
 * `Season.write()` 处触发（见 `docs/modules/server/season-profile.md`）。
 *
 * 跨系列的解析（指针指向合并成员的季）在数据层完成，纯函数只拿解析好的
 * `MainSeasonSource`，所以这里用 `mainSeasonSourceOf()` 构造，跟数据层同一个入口。
 */
function season(
	patch: Partial<{
		path: string;
		title: string;
		description: string;
		date: [number?, number?];
		types: number[];
		status: number;
	}> = {},
) {
	return {
		path: '第 1 季',
		title: '第 1 季',
		description: '',
		date: [] as [number?, number?],
		types: [] as number[],
		status: 0,
		...patch,
	};
}

function series(patch: Partial<Parameters<typeof pickSeriesTitle>[0]> = {}) {
	return {
		mainSeasonId: '',
		seasons: [],
		title: '葬送的芙莉莲',
		description: '精灵魔法使的旅途',
		date: [2023, 9] as [year?: number, month?: number],
		types: [1],
		status: 3,
		...patch,
	};
}

describe('findMainSeason', () => {
	it('没有主季时返回 undefined', () => {
		expect(isUndefined(findMainSeason(series()))).toBe(true);
	});

	it('指针悬空时静默回落，不抛错', () => {
		expect(isUndefined(findMainSeason(series({ mainSeasonId: 'gone' })))).toBe(true);
	});

	it('指针命中时返回该季配置', () => {
		const found = findMainSeason(series({ mainSeasonId: 's1', seasons: [{ ...season(), id: 's1' }] }));
		expect(found?.title).toBe('第 1 季');
	});
});

describe('isSeasonTitleSet', () => {
	it('标题等于季目录名视为未设置', () => {
		expect(isSeasonTitleSet('第 1 季', '第 1 季')).toBe(false);
	});

	it('空白标题视为未设置', () => {
		expect(isSeasonTitleSet('   ', '第 1 季')).toBe(false);
	});

	it('真正设置的标题才生效', () => {
		expect(isSeasonTitleSet('葬送的芙莉莲', '第 1 季')).toBe(true);
	});

	it('标题等于任一默认基准都视为未设置（成员季标题常是所属系列的名字）', () => {
		expect(isSeasonTitleSet('乡下大叔成为剑圣 第二季', '2', '乡下大叔成为剑圣 第二季')).toBe(false);
		expect(isSeasonTitleSet('第二季 后半', '2', '乡下大叔成为剑圣 第二季')).toBe(true);
	});
});

describe('hasSeasonProfile', () => {
	it('全空或全是哨兵值时不算有资料', () => {
		expect(hasSeasonProfile(season(), '第 1 季')).toBe(false);
		expect(hasSeasonProfile(season({ description: '  ', date: [2023] }), '第 1 季')).toBe(false);
	});

	it('任一字段会覆盖系列默认值就算有资料', () => {
		expect(hasSeasonProfile(season({ title: '葬送的芙莉莲' }), '第 1 季')).toBe(true);
		expect(hasSeasonProfile(season({ description: '官方简介' }), '第 1 季')).toBe(true);
		expect(hasSeasonProfile(season({ date: [2023, 9] }), '第 1 季')).toBe(true);
		expect(hasSeasonProfile(season({ types: [1] }), '第 1 季')).toBe(true);
		expect(hasSeasonProfile(season({ status: 3 }), '第 1 季')).toBe(true);
	});

	it('只有「等于所属系列名」的标题不算资料：投影会把它当默认值', () => {
		expect(hasSeasonProfile(season({ path: '2', title: '某作品 第二季' }), '2', '某作品 第二季')).toBe(false);
	});
});

describe('系列字段投影', () => {
	it('没有主季时逐字段回落系列默认值', () => {
		const store = series();
		expect(pickSeriesTitle(store)).toBe('葬送的芙莉莲');
		expect(pickSeriesDescription(store)).toBe('精灵魔法使的旅途');
		expect(pickSeriesDate(store)).toEqual([2023, 9]);
		expect(pickSeriesTypes(store)).toEqual([1]);
		expect(pickSeriesStatus(store)).toBe(3);
	});

	it('指针悬空时同样回落系列默认值', () => {
		const store = series({ mainSeasonId: 'gone' });
		expect(pickSeriesTitle(store)).toBe('葬送的芙莉莲');
		expect(pickSeriesStatus(store)).toBe(3);
	});

	it('主季设置过的字段覆盖系列值', () => {
		const store = series({ mainSeasonId: 's1' });
		const source = mainSeasonSourceOf(
			season({
				title: '葬送的芙莉莲 第一季',
				description: '官方简介',
				date: [2023, 9],
				types: [1, 5],
				status: 2,
			}),
		);
		expect(pickSeriesTitle(store, source)).toBe('葬送的芙莉莲 第一季');
		expect(pickSeriesDescription(store, source)).toBe('官方简介');
		expect(pickSeriesDate(store, source)).toEqual([2023, 9]);
		expect(pickSeriesTypes(store, source)).toEqual([1, 5]);
		expect(pickSeriesStatus(store, source)).toBe(2);
	});

	it('主季未设置的字段保留系列值，不被空值清空', () => {
		const store = series({ mainSeasonId: 's1' });
		const source = mainSeasonSourceOf(season({ title: '第 1 季', description: '  ', date: [2023], types: [], status: 0 }));
		expect(pickSeriesTitle(store, source)).toBe('葬送的芙莉莲');
		expect(pickSeriesDescription(store, source)).toBe('精灵魔法使的旅途');
		expect(pickSeriesDate(store, source)).toEqual([2023, 9]);
		expect(pickSeriesTypes(store, source)).toEqual([1]);
		expect(pickSeriesStatus(store, source)).toBe(3);
	});

	it('主季标题等于季目录名时用系列自己的标题', () => {
		const store = series({ mainSeasonId: 's1' });
		expect(pickSeriesTitle(store, mainSeasonSourceOf(season({ title: '第 1 季', path: '第 1 季' })))).toBe(
			'葬送的芙莉莲',
		);
	});

	it('合并成员的季当主季时：资料生效，但标题是系列名时不改组标题', () => {
		const store = series({ mainSeasonId: 'member-season' });
		const source = mainSeasonSourceOf(
			season({
				path: '2',
				title: '葬送的芙莉莲 第二季',
				description: '第二季简介',
				date: [2024, 1],
				status: 4,
			}),
			'葬送的芙莉莲 第二季',
		);
		// 标题等于所属系列的名字 → 视为默认标题，主系列的标题不被改写
		expect(pickSeriesTitle(store, source)).toBe('葬送的芙莉莲');
		expect(pickSeriesDescription(store, source)).toBe('第二季简介');
		expect(pickSeriesDate(store, source)).toEqual([2024, 1]);
		expect(pickSeriesStatus(store, source)).toBe(4);
	});
});
