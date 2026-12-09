import { describe, expect, it } from 'vitest';
import { isUndefined } from '@wang-yige/utils';
import { hasSeasonDate, hasSeasonProfile, isSeasonTitleSet } from '~shared/season-profile';
import {
	findMainSeason,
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
 */
function season(
	patch: Partial<{
		id: string;
		path: string;
		title: string;
		description: string;
		date: [number?, number?];
		types: number[];
		status: number;
	}> = {},
) {
	return {
		id: 's1',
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
		seasons: [season()],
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
		const found = findMainSeason(series({ mainSeasonId: 's1' }));
		expect(found?.id).toBe('s1');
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
});

describe('hasSeasonProfile', () => {
	it('全空或全是哨兵值时不算有资料', () => {
		expect(hasSeasonProfile(season({ title: '第 1 季' }), '第 1 季')).toBe(false);
		expect(hasSeasonProfile(season({ description: '  ', date: [2023] }), '第 1 季')).toBe(false);
	});

	it('任一字段会覆盖系列默认值就算有资料', () => {
		expect(hasSeasonProfile(season({ title: '葬送的芙莉莲' }), '第 1 季')).toBe(true);
		expect(hasSeasonProfile(season({ description: '官方简介' }), '第 1 季')).toBe(true);
		expect(hasSeasonProfile(season({ date: [2023, 9] }), '第 1 季')).toBe(true);
		expect(hasSeasonProfile(season({ types: [1] }), '第 1 季')).toBe(true);
		expect(hasSeasonProfile(season({ status: 3 }), '第 1 季')).toBe(true);
	});
});

describe('hasSeasonDate', () => {
	it('缺月份不算完整日期', () => {
		expect(hasSeasonDate([2023])).toBe(false);
		expect(hasSeasonDate([])).toBe(false);
	});

	it('年月都有才算完整日期', () => {
		expect(hasSeasonDate([2023, 9])).toBe(true);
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
		const store = series({
			mainSeasonId: 's1',
			seasons: [
				season({
					title: '葬送的芙莉莲 第一季',
					description: '官方简介',
					date: [2023, 9],
					types: [1, 5],
					status: 2,
				}),
			],
		});
		expect(pickSeriesTitle(store)).toBe('葬送的芙莉莲 第一季');
		expect(pickSeriesDescription(store)).toBe('官方简介');
		expect(pickSeriesDate(store)).toEqual([2023, 9]);
		expect(pickSeriesTypes(store)).toEqual([1, 5]);
		expect(pickSeriesStatus(store)).toBe(2);
	});

	it('主季未设置的字段保留系列值，不被空值清空', () => {
		const store = series({
			mainSeasonId: 's1',
			seasons: [season({ title: '第 1 季', description: '  ', date: [2023], types: [], status: 0 })],
		});
		expect(pickSeriesTitle(store)).toBe('葬送的芙莉莲');
		expect(pickSeriesDescription(store)).toBe('精灵魔法使的旅途');
		expect(pickSeriesDate(store)).toEqual([2023, 9]);
		expect(pickSeriesTypes(store)).toEqual([1]);
		expect(pickSeriesStatus(store)).toBe(3);
	});

	it('主季标题等于季目录名时用系列自己的标题', () => {
		const store = series({ mainSeasonId: 's1', seasons: [season({ title: '第 1 季', path: '第 1 季' })] });
		expect(pickSeriesTitle(store)).toBe('葬送的芙莉莲');
	});
});
