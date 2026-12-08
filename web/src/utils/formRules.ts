import type { FormItemRule } from 'element-plus';

/**
 * 表单项的公共校验规则。
 *
 * 抽成纯函数是为了能单独测：`el-form` 的规则平时只能靠点界面验证，
 * 而这些规则恰恰是「差一个 trim 就允许纯空格提交」的地方。
 */

/**
 * 必填，且 **trim 后**不能为空。
 *
 * 不能只写 `{ required: true }`：Element 认为 `'   '` 是非空字符串，
 * 纯空格能一路提交到服务端，再由服务端回一句「不能为空」——用户看到的是
 * 「明明填了却报错」。`required: true` 仍然保留，只为了让标签带上必填星号。
 */
export function requiredName(label: string): FormItemRule {
	return {
		required: true,
		trigger: 'blur',
		validator: (_rule: unknown, value: string, callback: (error?: Error) => void) => {
			if (value && value.trim()) {
				callback();
				return;
			}
			callback(new Error(`请填写${label}`));
		},
	};
}
