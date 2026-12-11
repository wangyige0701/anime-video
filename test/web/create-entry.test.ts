import { describe, expect, it } from 'vitest';
import { dropRegistration, putRegistration, actionForRoute, type CreateEntryAction } from '@/utils/createEntryRegistry';

/**
 * 「添加」动作注册表的语义。
 *
 * 守两个回归：
 * 1. 从详情页回到首页后按钮不见——首页在 `keep-alive` 白名单里，返回时不重新挂载，
 *    若详情页卸载时把唯一的槽位清空，首页再也不会写回去。所以按页面分条登记、只删自己那条。
 * 2. 收藏 / 历史 / 设置 / 搜索这些**没登记过**的页面继承了首页的「添加动画」——
 *    早先按「栈顶」取，而首页被挂起后它的记录一直留在栈里。现在只有与当前路由同名的那条
 *    算数，没登记就是 `null`。
 */

const action = (label: string): CreateEntryAction => ({ label, run: () => label });

describe('添加动作注册表', () => {
	it('后登记的页面在栈顶', () => {
		const index = Symbol('index');
		const detail = Symbol('detail');
		let list = putRegistration([], index, action('添加动画'), 'Index');
		list = putRegistration(list, detail, action('添加季'), 'Detail');
		expect(actionForRoute(list, 'Detail')?.label).toBe('添加季');
	});

	it('详情页卸载后栈顶回落到首页', () => {
		const index = Symbol('index');
		const detail = Symbol('detail');
		let list = putRegistration([], index, action('添加动画'), 'Index');
		list = putRegistration(list, detail, action('添加季'), 'Detail');
		list = dropRegistration(list, detail);
		expect(actionForRoute(list, 'Index')?.label).toBe('添加动画');
	});

	it('同一页面重复登记只留一条，并移到栈顶', () => {
		const index = Symbol('index');
		const detail = Symbol('detail');
		let list = putRegistration([], index, action('添加动画'), 'Index');
		list = putRegistration(list, detail, action('添加季'), 'Detail');
		// keep-alive 复访：首页再次登记，必须盖过还留在栈里的详情页
		list = putRegistration(list, index, action('添加动画'), 'Index');
		expect(list).toHaveLength(2);
		expect(actionForRoute(list, 'Index')?.label).toBe('添加动画');
	});

	it('空动作压住同一页面（手机与只读设备不该继承别页的按钮）', () => {
		const index = Symbol('index');
		const detail = Symbol('detail');
		let list = putRegistration([], index, action('添加动画'), 'Index');
		list = putRegistration(list, detail, null, 'Detail');
		expect(actionForRoute(list, 'Detail')).toBeNull();
		// 详情页卸载后仍然回到首页的按钮
		expect(actionForRoute(dropRegistration(list, detail), 'Index')?.label).toBe('添加动画');
	});

	/**
	 * 本次修的回归：首页被 `keep-alive` 挂起后，它的登记不会注销。
	 * 收藏页没有登记，就不该拿到首页的「添加动画」。
	 */
	it('没登记的页面拿不到别页的动作', () => {
		const index = Symbol('index');
		const list = putRegistration([], index, action('添加动画'), 'Index');
		expect(actionForRoute(list, 'Collect')).toBeNull();
		expect(actionForRoute(list, 'History')).toBeNull();
		expect(actionForRoute(list, 'SettingDownload')).toBeNull();
		// 同一个登记表里，首页自己的路由仍然有动作
		expect(actionForRoute(list, 'Index')?.label).toBe('添加动画');
	});

	it('路由名变化时取新路由的那条（同一页面换了路由重新登记）', () => {
		const owner = Symbol('page');
		let list = putRegistration([], owner, action('旧路由'), 'SettingAi');
		list = putRegistration(list, owner, action('新路由'), 'SettingBangumi');
		expect(actionForRoute(list, 'SettingBangumi')?.label).toBe('新路由');
		expect(actionForRoute(list, 'SettingAi')).toBeNull();
	});

	it('注销别人的记录不会误删，也不会原地改数组', () => {
		const index = Symbol('index');
		const stranger = Symbol('stranger');
		const list = putRegistration([], index, action('添加动画'), 'Index');
		const after = dropRegistration(list, stranger);
		expect(after).toHaveLength(1);
		expect(after).not.toBe(list);
		expect(list).toHaveLength(1);
	});
});
