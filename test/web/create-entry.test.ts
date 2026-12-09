import { describe, expect, it } from 'vitest';
import { dropRegistration, putRegistration, topAction, type CreateEntryAction } from '@/utils/createEntryRegistry';

/**
 * 「添加」动作注册表的栈语义。
 *
 * 守的是「从详情页回到首页后，添加按钮不见了」这个回归：首页在 `keep-alive` 白名单里，
 * 返回时不会重新挂载，`watchEffect` 也不会重跑；如果详情页卸载时把唯一的槽位清空，
 * 首页就再也不会写回去。注册表按页面分条登记后，详情页只删自己那条，栈顶自然回落。
 */

const action = (label: string): CreateEntryAction => ({ label, run: () => label });

describe('添加动作注册表', () => {
	it('后登记的页面在栈顶', () => {
		const index = Symbol('index');
		const detail = Symbol('detail');
		let list = putRegistration([], index, action('添加动画'));
		list = putRegistration(list, detail, action('添加季'));
		expect(topAction(list)?.label).toBe('添加季');
	});

	it('详情页卸载后栈顶回落到首页', () => {
		const index = Symbol('index');
		const detail = Symbol('detail');
		let list = putRegistration([], index, action('添加动画'));
		list = putRegistration(list, detail, action('添加季'));
		list = dropRegistration(list, detail);
		expect(topAction(list)?.label).toBe('添加动画');
	});

	it('同一页面重复登记只留一条，并移到栈顶', () => {
		const index = Symbol('index');
		const detail = Symbol('detail');
		let list = putRegistration([], index, action('添加动画'));
		list = putRegistration(list, detail, action('添加季'));
		// keep-alive 复访：首页再次登记，必须盖过还留在栈里的详情页
		list = putRegistration(list, index, action('添加动画'));
		expect(list).toHaveLength(2);
		expect(topAction(list)?.label).toBe('添加动画');
	});

	it('空动作压住下面的页面（手机与只读设备不该继承别页的按钮）', () => {
		const index = Symbol('index');
		const detail = Symbol('detail');
		let list = putRegistration([], index, action('添加动画'));
		list = putRegistration(list, detail, null);
		expect(topAction(list)).toBeNull();
		// 详情页卸载后仍然回到首页的按钮
		expect(topAction(dropRegistration(list, detail))?.label).toBe('添加动画');
	});

	it('注销别人的记录不会误删，也不会原地改数组', () => {
		const index = Symbol('index');
		const stranger = Symbol('stranger');
		const list = putRegistration([], index, action('添加动画'));
		const after = dropRegistration(list, stranger);
		expect(after).toHaveLength(1);
		expect(after).not.toBe(list);
		expect(list).toHaveLength(1);
	});
});
