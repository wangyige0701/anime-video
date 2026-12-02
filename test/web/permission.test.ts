import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 设备权限判定。
 *
 * 决定详情页的编辑入口（标题、简介、类型、状态、季集、图片排序）与设置页的管理分组
 * 是否渲染。判错的两个方向都很难看：只读设备上全是点了就 403 的按钮，或者反过来
 * 把电脑上的编辑功能吞掉。
 */

vi.mock('@/api/pairing', () => ({
	getPairingStatus: vi.fn(async () => ({ required: true, paired: true, scope: 'read' })),
}));

describe('权限档位', () => {
	beforeEach(() => {
		// 模块状态（权限档位、在途请求）随模块重载清空；mock 的调用记录也要一起清，
		// 否则上一个用例的请求次数会算到下一个用例头上
		vi.clearAllMocks();
		vi.resetModules();
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('只有明确的只读才拒绝编辑', async () => {
		const { allowsManage } = await import('@/utils/permission');
		expect(allowsManage('read')).toBe(false);
		expect(allowsManage('admin')).toBe(true);
		// 还没拿到（请求未返回或失败）按可编辑处理：本机永远是管理员，
		// 一次状态请求失败不该让电脑上的用户失去入口，真正的授权在服务端
		expect(allowsManage(null)).toBe(true);
	});

	it('只读档位下 useCanManage 为 false，管理档位为 true', async () => {
		const { setPermissionScope, useCanManage } = await import('@/utils/permission');
		const canManage = useCanManage();
		setPermissionScope('read');
		expect(canManage.value).toBe(false);
		setPermissionScope('admin');
		expect(canManage.value).toBe(true);
	});

	it('电脑形态才能编辑：只读时 false，管理员时 true', async () => {
		vi.stubGlobal('navigator', {
			userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36',
		});
		const { setPermissionScope, useEditable } = await import('@/utils/permission');
		const editable = useEditable();
		setPermissionScope('read');
		expect(editable.value).toBe(false);
		setPermissionScope('admin');
		expect(editable.value).toBe(true);
	});

	it('手机即使拿到管理码也不给编辑', async () => {
		vi.stubGlobal('navigator', {
			userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/131.0 Mobile Safari/537.36',
		});
		const { setPermissionScope, useEditable, useCanManage } = await import('@/utils/permission');
		setPermissionScope('admin');
		expect(useCanManage().value).toBe(true);
		expect(useEditable().value).toBe(false);
	});

	it('启动时的状态查询只发一次，结果写进权限档位', async () => {
		const { ensurePermission, useCanManage } = await import('@/utils/permission');
		const { getPairingStatus } = await import('@/api/pairing');
		const canManage = useCanManage();

		expect(canManage.value).toBe(true);
		await Promise.all([ensurePermission(), ensurePermission()]);
		await ensurePermission();
		expect(vi.mocked(getPairingStatus)).toHaveBeenCalledTimes(1);
		expect(canManage.value).toBe(false);
	});

	it('状态查询失败时保持可编辑，并允许下次重试', async () => {
		const { getPairingStatus } = await import('@/api/pairing');
		vi.mocked(getPairingStatus)
			.mockRejectedValueOnce(new Error('offline'))
			.mockResolvedValueOnce({ required: true, paired: true, scope: 'read' } as never);

		const { ensurePermission, useCanManage } = await import('@/utils/permission');
		const canManage = useCanManage();

		await ensurePermission();
		expect(canManage.value).toBe(true);
		await ensurePermission();
		expect(vi.mocked(getPairingStatus)).toHaveBeenCalledTimes(2);
		expect(canManage.value).toBe(false);
	});
});
