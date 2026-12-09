import { describe, expect, it, vi } from 'vitest';
import type { MainSeasonSource, SeasonProfileSource } from '@/utils/seasonProfile';
import {
	createSeasonProfile,
	isMainSeasonSelectable,
	mainSeasonOptions,
	profileFallbackOf,
} from '@/utils/seasonProfile';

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

/**
 * 主季候选。
 *
 * 判据与服务端投影共用 `shared/season-profile.ts`：能进下拉的季，切完页头一定会有变化。
 * 早先只认「已绑定 Bangumi 的季」，导致 42 个多季系列一个候选都没有、入口全库不渲染。
 */
function fakeSeasonSource(patch: Partial<MainSeasonSource> = {}): MainSeasonSource {
	return {
		id: 's1',
		path: 'E:\\动画\\葬送的芙莉莲\\第 1 季',
		// 目录名的默认标题，等价于「没填过」
		title: '第 1 季',
		description: '',
		date: [],
		types: [],
		status: 0,
		...patch,
	};
}

describe('isMainSeasonSelectable', () => {
	it('只有默认标题、其余全空时不算候选', () => {
		expect(isMainSeasonSelectable(fakeSeasonSource())).toBe(false);
	});

	it('标题等于季目录名视为默认标题（Windows 反斜杠路径同样能取到目录名）', () => {
		expect(isMainSeasonSelectable(fakeSeasonSource({ path: 'I:/番剧/某系列/正片', title: '正片' }))).toBe(false);
	});

	it('手填的任一资料字段就能当候选，不要求绑定 Bangumi', () => {
		expect(isMainSeasonSelectable(fakeSeasonSource({ title: '葬送的芙莉莲 第一季' }))).toBe(true);
		expect(isMainSeasonSelectable(fakeSeasonSource({ description: '官方简介' }))).toBe(true);
		expect(isMainSeasonSelectable(fakeSeasonSource({ date: [2023, 9] }))).toBe(true);
		expect(isMainSeasonSelectable(fakeSeasonSource({ types: [1] }))).toBe(true);
		expect(isMainSeasonSelectable(fakeSeasonSource({ status: 3 }))).toBe(true);
	});

	it('半截日期、空白简介不算资料', () => {
		expect(isMainSeasonSelectable(fakeSeasonSource({ date: [2023], description: '  ' }))).toBe(false);
	});

	it('成员季只有「等于所属系列名」的标题时不算候选：服务端投影也把它当默认标题', () => {
		const member = fakeSeasonSource({
			path: 'F:/动画/B/2',
			title: '某作品 第二季',
			ownerTitle: '某作品 第二季',
		});
		expect(isMainSeasonSelectable(member)).toBe(false);
	});

	it('成员季还有别的资料时仍是候选', () => {
		const member = fakeSeasonSource({
			path: 'F:/动画/B/2',
			title: '某作品 第二季',
			ownerTitle: '某作品 第二季',
			description: '第二季简介',
		});
		expect(isMainSeasonSelectable(member)).toBe(true);
	});
});

describe('mainSeasonOptions', () => {
	it('只留下有资料的季，选项名用季标题（OVA / 特别篇不靠编号区分）', () => {
		const list = [
			fakeSeasonSource({ id: 's1', path: '/lib/A/第 1 季', title: '第 1 季' }),
			fakeSeasonSource({ id: 's2', path: '/lib/A/第 2 季', title: '第二季', description: '有简介' }),
			fakeSeasonSource({ id: 's3', path: '/lib/A/ova', title: 'OVA', status: 3 }),
		];
		expect(mainSeasonOptions(list)).toEqual([
			{ id: 's2', label: '第二季' },
			{ id: 's3', label: 'OVA' },
		]);
	});

	it('季标题为空时退回位置编号', () => {
		const list = [
			fakeSeasonSource({ id: 's1', path: '/lib/A/正片', title: '  ', description: '有简介' }),
			fakeSeasonSource({ id: 's2', path: '/lib/A/2', title: '第二季', description: '有简介' }),
		];
		expect(mainSeasonOptions(list).map((option) => option.label)).toEqual(['第 1 季', '第二季']);
	});

	it('合并成员的季同样能选：标题就是它自己那一季的标题', () => {
		// 第一个是本系列的季，第二个是合并成员系列的季（独立目录，标题是它所属系列的名字）
		const list = [
			fakeSeasonSource({ id: 'own', path: 'I:/番剧/A/正片', title: '正片', description: '第一季简介' }),
			fakeSeasonSource({
				id: 'member',
				path: 'F:/动画/B/2',
				title: '某作品 第二季',
				description: '第二季简介',
			}),
		];
		expect(mainSeasonOptions(list)).toEqual([
			{ id: 'own', label: '正片' },
			{ id: 'member', label: '某作品 第二季' },
		]);
	});

	it('指针指向的那一季即使没资料也留在选项里：否则下拉会把 id 原样显示出来', () => {
		const list = [
			fakeSeasonSource({ id: 's1', path: '/lib/A/第 1 季' }),
			fakeSeasonSource({ id: 's2', path: '/lib/A/第 2 季', description: '有简介' }),
		];
		expect(mainSeasonOptions(list, 's1').map((option) => option.id)).toEqual(['s1', 's2']);
	});
});
