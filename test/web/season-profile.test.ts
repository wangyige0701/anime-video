import { describe, expect, it, vi } from 'vitest';
import type { SeasonProfileSource } from '@/utils/seasonProfile';
import { createSeasonProfile, profileFallbackOf } from '@/utils/seasonProfile';

/**
 * 季详情页的资料回落。
 *
 * 控件只认 `EditableProfile`：季字段为空时展示所属系列的值，但**编辑仍只写季字段**。
 * 这里用假对象验证「读回落、写落季」，不需要真实数据层。
 */

function fakeSeason(overrides: Partial<SeasonProfileSource> = {}): SeasonProfileSource {
	return {
		description: '',
		date: [],
		types: [],
		status: 0,
		descriptionRef: false,
		dateRef: false,
		typesRef: false,
		statusRef: false,
		updateDescription: vi.fn(async () => {}),
		updateDate: vi.fn(async () => {}),
		removeDate: vi.fn(async () => {}),
		updateTypes: vi.fn(async () => {}),
		updateStatus: vi.fn(async () => {}),
		removeStatus: vi.fn(async () => {}),
		...overrides,
	};
}

const fallback = {
	description: '系列简介',
	date: [2020, 4] as [number, number],
	types: [1, 3],
	status: 3,
};

describe('createSeasonProfile 的展示回落', () => {
	it('季字段为空（空串 / 空数组 / 0）时展示系列的值', () => {
		const profile = createSeasonProfile(fakeSeason(), fallback);
		expect(profile.description).toBe('系列简介');
		expect(profile.date).toEqual([2020, 4]);
		expect(profile.types).toEqual([1, 3]);
		expect(profile.status).toBe(3);
	});

	it('季字段有值时用季自己的值', () => {
		const profile = createSeasonProfile(
			fakeSeason({
				description: '本季简介',
				date: [2025, 10],
				types: [2],
				status: 4,
			}),
			fallback,
		);
		expect(profile.description).toBe('本季简介');
		expect(profile.date).toEqual([2025, 10]);
		expect(profile.types).toEqual([2]);
		expect(profile.status).toBe(4);
	});

	it('年月缺一个就当作未设置：半截日期不是有效日期', () => {
		const profile = createSeasonProfile(fakeSeason({ date: [2025] }), fallback);
		expect(profile.date).toEqual([2020, 4]);
	});

	it('没有回落来源时回落为空值，不会把系列值凭空造出来', () => {
		const profile = createSeasonProfile(fakeSeason());
		expect(profile.description).toBe('');
		expect(profile.date).toEqual([]);
		expect(profile.types).toEqual([]);
		expect(profile.status).toBe(0);
	});
});

describe('createSeasonProfile 的写入', () => {
	it('所有写操作都落在季上，不碰系列', async () => {
		const season = fakeSeason();
		const profile = createSeasonProfile(season, fallback);

		await profile.updateDescription('新的简介');
		await profile.updateDate(2026, 1);
		await profile.removeDate();
		await profile.updateTypes([5]);
		await profile.updateStatus(2);
		await profile.removeStatus();

		expect(season.updateDescription).toHaveBeenCalledWith('新的简介');
		expect(season.updateDate).toHaveBeenCalledWith(2026, 1);
		expect(season.removeDate).toHaveBeenCalled();
		expect(season.updateTypes).toHaveBeenCalledWith([5]);
		expect(season.updateStatus).toHaveBeenCalledWith(2);
		expect(season.removeStatus).toHaveBeenCalled();
	});

	it('loading 标记直接透传季的写库状态', () => {
		const profile = createSeasonProfile(fakeSeason({ descriptionRef: true, statusRef: true }), fallback);
		expect(profile.descriptionRef).toBe(true);
		expect(profile.statusRef).toBe(true);
		expect(profile.dateRef).toBe(false);
	});
});

describe('profileFallbackOf', () => {
	it('缺字段的系列摘要按空值处理', () => {
		expect(profileFallbackOf({})).toEqual({ description: '', date: [], types: [], status: 0 });
	});

	it('原样取出系列资料', () => {
		expect(profileFallbackOf({ description: 'x', date: [2021, 7], types: [4], status: 2 })).toEqual({
			description: 'x',
			date: [2021, 7],
			types: [4],
			status: 2,
		});
	});
});
