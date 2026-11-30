import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveServerHost } from '../../shared/server-route-config';

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('resolveServerHost', () => {
	it('配置为回环地址时改用页面主机名', () => {
		vi.stubGlobal('location', { hostname: '192.168.1.10' });
		expect(resolveServerHost('localhost')).toBe('192.168.1.10');
		expect(resolveServerHost('127.0.0.1')).toBe('192.168.1.10');
	});

	it('页面本身就在本机时保持回环地址', () => {
		vi.stubGlobal('location', { hostname: 'localhost' });
		expect(resolveServerHost('localhost')).toBe('localhost');
	});

	it('显式配置了具体主机时不被页面覆盖', () => {
		vi.stubGlobal('location', { hostname: '192.168.1.10' });
		expect(resolveServerHost('media.local')).toBe('media.local');
	});

	it('没有 location 时原样返回（服务端与测试环境）', () => {
		expect(resolveServerHost('localhost')).toBe('localhost');
	});
});
