import { describe, expect, it } from 'vitest';
import { requiredName } from '@/utils/formRules';

/**
 * 目录名必填规则的边界。
 *
 * 守的是「纯空格算不算填了」：Element 自带的 `required` 认为空格是非空字符串，
 * 放过去就会在服务端才报错，用户以为是系统有问题。
 */
describe('必填规则', () => {
	const check = (value: string) => {
		const rule = requiredName('季目录名');
		let message = '';
		(rule.validator as (rule: unknown, value: string, callback: (error?: Error) => void) => void)(
			rule,
			value,
			(error) => {
				message = error?.message ?? '';
			},
		);
		return message;
	};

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
