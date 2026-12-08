import { describe, expect, it } from 'vitest';
import { normalizeMikanBaseUrl, isAllowedMikanBaseUrl } from '~shared/download-defaults';
import { settingsUpdateSchema } from '~server/src/schema/settings';

/**
 * 蜜柑基址的校验边界。
 *
 * 这个值会被拼进真实请求，所以校验必须比「看起来像 URL」更严：协议固定 https、
 * host 在白名单内、不带路径与端口。放开之后接口就成了 SSRF 跳板（见设计 04 第七节）。
 */
describe('蜜柑基址校验', () => {
	it('只接受白名单内的 https origin', () => {
		expect(isAllowedMikanBaseUrl('https://mikanime.tv')).toBe(true);
		expect(isAllowedMikanBaseUrl('https://mikanani.me')).toBe(true);
		// 大小写不敏感，host 归一化后比较
		expect(isAllowedMikanBaseUrl('https://MIKANIME.TV')).toBe(true);
	});

	it('拒绝非 https、非白名单 host、带路径或端口', () => {
		expect(isAllowedMikanBaseUrl('http://mikanime.tv')).toBe(false);
		expect(isAllowedMikanBaseUrl('https://example.com')).toBe(false);
		expect(isAllowedMikanBaseUrl('https://mikanime.tv.example.com')).toBe(false);
		expect(isAllowedMikanBaseUrl('https://mikanime.tv:8443')).toBe(false);
		expect(isAllowedMikanBaseUrl('https://mikanime.tv/Home')).toBe(false);
		expect(isAllowedMikanBaseUrl('file:///c:/windows')).toBe(false);
		expect(isAllowedMikanBaseUrl('mikanime.tv')).toBe(false);
	});

	it('基址归一化去掉结尾斜杠，空值回落默认域名', () => {
		expect(normalizeMikanBaseUrl(' https://mikanani.me/// ')).toBe('https://mikanani.me');
		expect(normalizeMikanBaseUrl('')).toBe('https://mikanime.tv');
		expect(normalizeMikanBaseUrl(undefined)).toBe('https://mikanime.tv');
	});

	it('设置补丁里的下载段接受合法值', () => {
		const result = settingsUpdateSchema.safeParse({
			download: {
				mikan: {
					baseUrl: 'https://mikanani.me/',
					proxy: 'http://127.0.0.1:7890',
					timeout: 20000,
					concurrency: 3,
				},
			},
		});
		expect(result.success).toBe(true);
	});

	it('空基址是「恢复默认」的合法输入', () => {
		expect(settingsUpdateSchema.safeParse({ download: { mikan: { baseUrl: '' } } }).success).toBe(true);
	});

	it('拒绝白名单外的地址与非法代理', () => {
		expect(
			settingsUpdateSchema.safeParse({ download: { mikan: { baseUrl: 'https://example.com' } } }).success,
		).toBe(false);
		expect(settingsUpdateSchema.safeParse({ download: { mikan: { baseUrl: 'http://mikanime.tv' } } }).success).toBe(
			false,
		);
		expect(
			settingsUpdateSchema.safeParse({ download: { mikan: { proxy: 'socks5://127.0.0.1:1080' } } }).success,
		).toBe(false);
	});

	it('下载段不接受未声明的字段', () => {
		expect(
			settingsUpdateSchema.safeParse({ download: { mikan: { baseUrl: 'https://mikanime.tv', extra: 1 } } })
				.success,
		).toBe(false);
		expect(settingsUpdateSchema.safeParse({ download: { nyaa: {} } }).success).toBe(false);
	});
});
