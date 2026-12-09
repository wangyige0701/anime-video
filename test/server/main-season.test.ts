import { describe, expect, it } from 'vitest';
import { hasSeasonDate, hasSeasonProfile } from '~shared/season-profile';
import {
	mainSeasonSourceOf,
	pickSeriesDate,
	pickSeriesDescription,
	pickSeriesStatus,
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
 *
 * **标题不在投影里**：系列标题与季标题互相独立，这里没有任何标题用例。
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

function series(
	patch: Partial<{
		description: string;
		date: [year?: number, month?: number];
		types: number[];
		status: number;
	}> = {},
) {
	return {
		description: '精灵魔法使的旅途',
		date: [2023, 9] as [year?: number, month?: number],
		types: [1],
		status: 3,
		...patch,
	};
}

describe('hasSeasonProfile', () => {
	it('全空或全是哨兵值时不算有资料', () => {
		expect(hasSeasonProfile(season())).toBe(false);
		expect(hasSeasonProfile(season({ description: '  ', date: [2023] }))).toBe(false);
	});

	it('简介 / 日期 / 类型 / 状态任一有效就算有资料', () => {
		expect(hasSeasonProfile(season({ description: '官方简介' }))).toBe(true);
		expect(hasSeasonProfile(season({ date: [2023, 9] }))).toBe(true);
		expect(hasSeasonProfile(season({ types: [1] }))).toBe(true);
		expect(hasSeasonProfile(season({ status: 3 }))).toBe(true);
	});

	it('只有标题不算资料：标题不参与投影，切过去页头不会变', () => {
		expect(hasSeasonProfile(season({ title: '某作品 第二季' }))).toBe(false);
		expect(hasSeasonProfile(season({ path: '2', title: '葬送的芙莉莲' }))).toBe(false);
	});
});

describe('hasSeasonDate', () => {
	it('年月齐才算有效日期', () => {
		expect(hasSeasonDate([2023, 9])).toBe(true);
		expect(hasSeasonDate([2023])).toBe(false);
		expect(hasSeasonDate([])).toBe(false);
		expect(hasSeasonDate(void 0)).toBe(false);
	});
});

describe('系列字段投影', () => {
	it('没有主季时逐字段回落系列默认值', () => {
		const store = series();
		expect(pickSeriesDescription(store)).toBe('精灵魔法使的旅途');
		expect(pickSeriesDate(store)).toEqual([2023, 9]);
		expect(pickSeriesTypes(store)).toEqual([1]);
		expect(pickSeriesStatus(store)).toBe(3);
	});

	it('主季设置过的字段覆盖系列值', () => {
		const store = series();
		const source = mainSeasonSourceOf(
			season({
				description: '官方简介',
				date: [2022, 4],
				types: [1, 5],
				status: 2,
			}),
		);
		expect(pickSeriesDescription(store, source)).toBe('官方简介');
		expect(pickSeriesDate(store, source)).toEqual([2022, 4]);
		expect(pickSeriesTypes(store, source)).toEqual([1, 5]);
		expect(pickSeriesStatus(store, source)).toBe(2);
	});

	it('主季未设置的字段保留系列值，不被空值清空', () => {
		const store = series();
		const source = mainSeasonSourceOf(season({ description: '  ', date: [2023], types: [], status: 0 }));
		expect(pickSeriesDescription(store, source)).toBe('精灵魔法使的旅途');
		expect(pickSeriesDate(store, source)).toEqual([2023, 9]);
		expect(pickSeriesTypes(store, source)).toEqual([1]);
		expect(pickSeriesStatus(store, source)).toBe(3);
	});

	it('资料源只带四个字段：季标题不会进入投影', () => {
		const source = mainSeasonSourceOf(season({ title: '葬送的芙莉莲 第一季', description: '官方简介' }));
		expect(source).toEqual({
			description: '官方简介',
			date: [],
			types: [],
			status: 0,
		});
	});

	it('合并成员的季当主季时，四个字段照常生效', () => {
		const store = series();
		const source = mainSeasonSourceOf(
			season({
				path: '2',
				title: '葬送的芙莉莲 第二季',
				description: '第二季简介',
				date: [2024, 1],
				status: 4,
			}),
		);
		expect(pickSeriesDescription(store, source)).toBe('第二季简介');
		expect(pickSeriesDate(store, source)).toEqual([2024, 1]);
		expect(pickSeriesStatus(store, source)).toBe(4);
	});
});
