import { describe, expect, it } from 'vitest';
import { MAX_ENTRY_NAME_LENGTH, isValidEntryName, normalizeEntryName } from '~server/src/library/names';

describe('目录名策略', () => {
	it('规范化空白、全角字符与结尾点', () => {
		expect(normalizeEntryName('  某动画  第一季 ')).toBe('某动画 第一季');
		expect(normalizeEntryName('某动画　　第一季')).toBe('某动画 第一季');
		expect(normalizeEntryName('某动画.')).toBe('某动画');
		expect(normalizeEntryName('某动画 . . ')).toBe('某动画');
	});

	it('拒绝空值、点与点开头目录', () => {
		for (const name of ['', '   ', '.', '..', '.hidden', '.img', '.data']) {
			expect(() => normalizeEntryName(name)).toThrow('目录名不可用');
		}
	});

	it('拒绝路径分隔符与 Windows 非法字符', () => {
		for (const name of ['a/b', 'a\\b', 'a:b', 'a*b', 'a?b', 'a"b', 'a<b', 'a>b', 'a|b', 'a／b', 'a：b']) {
			expect(() => normalizeEntryName(name)).toThrow('目录名不可用');
		}
	});

	it('拒绝控制字符、零宽字符与 RTL 覆盖字符', () => {
		expect(() => normalizeEntryName('动画\u0000')).toThrow('目录名不可用');
		expect(() => normalizeEntryName('动画\u200b')).toThrow('目录名不可用');
		expect(() => normalizeEntryName('动画\u202e第一季')).toThrow('目录名不可用');
	});

	it('拒绝 Windows 保留名（忽略大小写与扩展名）', () => {
		for (const name of ['CON', 'con', 'Con.txt', 'PRN', 'AUX', 'NUL', 'COM1', 'LPT9']) {
			expect(() => normalizeEntryName(name)).toThrow('保留名');
		}
		// 点前带空格、以及设备控制台名同样被 Windows 当成保留名
		for (const name of ['CON .txt', 'CON.', 'conin$', 'CONOUT$.mp4', 'LPT1 .mkv']) {
			expect(() => normalizeEntryName(name)).toThrow('保留名');
		}
		// 只是前缀相同不算保留名
		expect(normalizeEntryName('CONAN')).toBe('CONAN');
		expect(normalizeEntryName('COM10')).toBe('COM10');
		expect(normalizeEntryName('COM1 特别篇.mp4')).toBe('COM1 特别篇.mp4');
	});

	it('拒绝超长名称，按字符数而不是字节数', () => {
		expect(() => normalizeEntryName('动'.repeat(MAX_ENTRY_NAME_LENGTH + 1))).toThrow('不能超过');
		expect(normalizeEntryName('动'.repeat(MAX_ENTRY_NAME_LENGTH))).toHaveLength(MAX_ENTRY_NAME_LENGTH);
	});

	it('常见番剧名可以原样使用', () => {
		for (const name of ['进击的巨人 最终季', 'Re Zero 第一季', '【推しの子】', '86 -不存在的战区-']) {
			expect(normalizeEntryName(name)).toBe(name);
		}
		expect(isValidEntryName('正常名字')).toBe(true);
		expect(isValidEntryName('a/b')).toBe(false);
	});
});
