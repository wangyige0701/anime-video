import { describe, expect, it } from 'vitest';
import { directoryNameOfPath, joinPathPreview, sanitizeEntryName, suggestSeasonName } from '@/utils/entryName';

/**
 * 目录名自动填充的前端净化。
 *
 * 服务端 `normalizeEntryName()` 才是唯一裁判，这里只保证「从条目名填进输入框」这一步
 * 不会带进明显会失败的字符。用例按「条目名里真实出现过的东西」取：
 * `:`、`/`、全角符号、结尾的 `!` 与点、Windows 保留名、超长日文名。
 */
describe('sanitizeEntryName', () => {
	it('把路径分隔符与 Windows 非法字符换成空格，不留下双空格', () => {
		expect(sanitizeEntryName('Re:Zero / 从零开始')).toBe('Re Zero 从零开始');
		expect(sanitizeEntryName('Fate/Zero?')).toBe('Fate Zero');
	});

	it('NFKC 归一化全角符号与数字', () => {
		expect(sanitizeEntryName('Ｆａｔｅ／Ｚｅｒｏ')).toBe('Fate Zero');
		expect(sanitizeEntryName('第１季')).toBe('第1季');
	});

	it('去掉开头与结尾的点、空格：点目录会被扫描跳过，结尾点会被 Windows 截断', () => {
		expect(sanitizeEntryName('  .hack//SIGN  ')).toBe('hack SIGN');
		expect(sanitizeEntryName('某动画...')).toBe('某动画');
	});

	it('零宽字符与控制字符一起清掉', () => {
		expect(sanitizeEntryName('进击\u200b的\u0007巨人')).toBe('进击的巨人');
	});

	it('Windows 保留名追加下划线，保留可读性', () => {
		expect(sanitizeEntryName('CON')).toBe('CON_');
		expect(sanitizeEntryName('lpt1.txt')).toBe('lpt1.txt_');
		// 只是以保留名开头的不算：CONAN 是合法目录名
		expect(sanitizeEntryName('CONAN')).toBe('CONAN');
	});

	it('超长名字按码点截断到 80 个字符，不切半个 emoji', () => {
		const long = 'あ'.repeat(120);
		expect(Array.from(sanitizeEntryName(long))).toHaveLength(80);
		const emoji = '🎬'.repeat(90);
		const clipped = sanitizeEntryName(emoji);
		expect(Array.from(clipped)).toHaveLength(80);
		expect(clipped).toBe('🎬'.repeat(80));
	});

	it('洗不出合法名字时返回空串，交给用户手填', () => {
		expect(sanitizeEntryName('')).toBe('');
		expect(sanitizeEntryName('   ')).toBe('');
		expect(sanitizeEntryName('///')).toBe('');
		expect(sanitizeEntryName('...')).toBe('');
	});
});

describe('目录名建议值与路径预览', () => {
	it('季目录名的写法建议按现有季数递增（只进占位，不预填）', () => {
		expect(suggestSeasonName(0)).toBe('第 1 季');
		expect(suggestSeasonName(3)).toBe('第 4 季');
	});

	it('路径预览按根目录的分隔符拼，不混用斜杠', () => {
		expect(joinPathPreview('E:\\动画', '某动画')).toBe('E:\\动画\\某动画');
		expect(joinPathPreview('/mnt/media/', '某动画')).toBe('/mnt/media/某动画');
		expect(joinPathPreview('E:\\动画', '')).toBe('E:\\动画');
		expect(joinPathPreview('', '某动画')).toBe('某动画');
	});

	it('从季的绝对路径反解目录名：判重比的是目录名，不是标题', () => {
		expect(directoryNameOfPath('I:\\番剧\\某动画\\第 2 季')).toBe('第 2 季');
		expect(directoryNameOfPath('/mnt/media/某动画/第 2 季/')).toBe('第 2 季');
		expect(directoryNameOfPath('第 2 季')).toBe('第 2 季');
		expect(directoryNameOfPath('')).toBe('');
	});
});
