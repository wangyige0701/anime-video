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

/**
 * 未配对时的拦截开关。
 *
 * 未配对设备的所有业务请求都是 401，主界面只会是空白加一串弹窗；而下载安装包的入口
 * 只在电脑上显示，手机用户于是卡在「不配对不能下载、不下载又配对不了」。
 * 这个开关决定是否用配对页（含下载入口）替代整个界面。
 */
describe('配对拦截', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();
	});

	it('服务端明确说未配对时才拦截', async () => {
		const { getPairingStatus } = await import('@/api/pairing');
		vi.mocked(getPairingStatus).mockResolvedValueOnce({ required: true, paired: false, scope: null } as never);

		const { ensurePermission, usePairingGate } = await import('@/utils/permission');
		const gate = usePairingGate();
		// 还没拿到结果：不拦截，免得一次慢请求把用户挡在门外
		expect(gate.value).toBe(false);

		await ensurePermission();
		expect(gate.value).toBe(true);
	});

	it('已配对与未开启配对都不拦截', async () => {
		const { getPairingStatus } = await import('@/api/pairing');
		vi.mocked(getPairingStatus).mockResolvedValueOnce({ required: true, paired: true, scope: 'read' } as never);
		const first = await import('@/utils/permission');
		const pairedGate = first.usePairingGate();
		await first.ensurePermission();
		expect(pairedGate.value).toBe(false);

		// 关闭配对校验时服务端会回 required: false、paired: false，这也不该拦
		vi.resetModules();
		vi.mocked(getPairingStatus).mockResolvedValueOnce({ required: false, paired: false, scope: null } as never);
		const second = await import('@/utils/permission');
		const disabledGate = second.usePairingGate();
		await second.ensurePermission();
		expect(disabledGate.value).toBe(false);
	});

	it('状态查询失败时不拦在门外', async () => {
		const { getPairingStatus } = await import('@/api/pairing');
		vi.mocked(getPairingStatus).mockRejectedValueOnce(new Error('offline'));

		const { ensurePermission, usePairingGate } = await import('@/utils/permission');
		const gate = usePairingGate();
		await ensurePermission();
		expect(gate.value).toBe(false);
	});

	it('业务请求 401 后立刻切到配对页，不必等刷新', async () => {
		const { getPairingStatus } = await import('@/api/pairing');
		vi.mocked(getPairingStatus).mockResolvedValueOnce({ required: true, paired: true, scope: 'admin' } as never);

		const { ensurePermission, usePairingGate } = await import('@/utils/permission');
		const gate = usePairingGate();
		await ensurePermission();
		expect(gate.value).toBe(false);

		const { markUnpaired } = await import('@/utils/pairingState');
		markUnpaired();
		expect(gate.value).toBe(true);
	});
});
