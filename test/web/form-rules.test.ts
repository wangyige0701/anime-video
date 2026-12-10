import { describe, expect, it } from 'vitest';
import type { FormItemRule } from 'element-plus';
import { entryNameRule, requiredName, uniqueNameRule } from '@/utils/formRules';

/**
 * 目录名相关的表单规则。
 *
 * 守两件事：纯空格算不算填了（Element 自带的 `required` 认为空格是非空字符串），
 * 以及「这个名字已经存在」——判重必须发生在提交之前，否则用户点了「创建」才看到 409。
 */

/** 跑一次规则，返回错误文案（空串表示通过） */
function messageOf(rule: FormItemRule, value: string) {
	let message = '';
	(rule.validator as (rule: unknown, value: string, callback: (error?: Error) => void) => void)(
		rule,
		value,
		(error) => {
			message = error?.message ?? '';
		},
	);
	return message;
}

describe('必填规则', () => {
	const check = (value: string) => messageOf(requiredName('季目录名'), value);

	it('正常名字通过', () => {
		expect(check('第 1 季')).toBe('');
		expect(check('某动画')).toBe('');
	});

	it('空串与纯空格都不通过，提示带上字段名', () => {
		expect(check('')).toBe('请填写季目录名');
		expect(check('   ')).toBe('请填写季目录名');
		expect(check('\t\n')).toBe('请填写季目录名');
	});

	it('首尾带空格但中间有内容算填了', () => {
		expect(check('  第 1 季  ')).toBe('');
	});
});

describe('目录名合法性规则', () => {
	const check = (value: string) => messageOf(entryNameRule(), value);

	it('正常名字通过（首尾空白不算问题，提交时会 trim）', () => {
		expect(check('进击的巨人 最终季')).toBe('');
		expect(check('  第 2 季  ')).toBe('');
	});

	it('空值不报错：空着由必填规则负责，避免同一处冒两条错误', () => {
		expect(check('')).toBe('');
		expect(check('   ')).toBe('');
	});

	it('非法字符、点开头、保留名与超长都给服务端同一句原因', () => {
		expect(check('a/b')).toBe('目录名不可用：不能包含 / \\ : * ? " < > |');
		expect(check('.hidden')).toBe('目录名不可用：不能以点开头（点目录会被扫描跳过）');
		expect(check('CON')).toContain('保留名');
		expect(check('动'.repeat(81))).toBe('目录名不可用：不能超过 80 个字符');
	});

	it('全角符号先归一化再判定：全角斜杠不是合法字符', () => {
		expect(check('a／b')).toContain('不能包含');
	});
});

describe('重名规则', () => {
	const existing = ['第 1 季', 'Extra'];

	it('撞上已有名字时给出提示', () => {
		expect(
			messageOf(
				uniqueNameRule('季目录', () => existing, '该系列下已有同名季目录'),
				'第 1 季',
			),
		).toBe('该系列下已有同名季目录');
	});

	it('大小写不同也算重名：Windows 文件名不区分大小写', () => {
		expect(
			messageOf(
				uniqueNameRule('季目录', () => existing),
				'extra',
			),
		).toBe('季目录已存在，请换一个');
	});

	it('全角空格同样算重名：NFKC 后与半角写法指向同一个目录', () => {
		expect(
			messageOf(
				uniqueNameRule('季目录', () => ['第　1　季']),
				'第 1 季',
			),
		).not.toBe('');
	});

	it('不撞名通过；空值不报错（必填规则负责）', () => {
		expect(
			messageOf(
				uniqueNameRule('季目录', () => existing),
				'OVA',
			),
		).toBe('');
		expect(
			messageOf(
				uniqueNameRule('季目录', () => existing),
				'',
			),
		).toBe('');
	});

	it('取值函数每次校验都读最新列表：换系列后判重基线跟着变', () => {
		let taken = ['第 1 季'];
		const rule = uniqueNameRule('季目录', () => taken);
		expect(messageOf(rule, 'OVA')).toBe('');
		taken = ['第 1 季', 'OVA'];
		expect(messageOf(rule, 'OVA')).not.toBe('');
	});
});
