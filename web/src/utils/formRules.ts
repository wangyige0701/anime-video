import type { FormItemRule } from 'element-plus';
import { checkEntryName, isSameEntryName } from '~shared/entry-name';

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

/**
 * 目录名的合法性：非法字符、点开头、Windows 保留名、长度上限。
 *
 * 规则本体在 `shared/entry-name.ts`，与服务端 `normalizeEntryName()` 是同一份——
 * 前端自己写一套的话，服务端会拒、前端却显示通过，用户只会觉得按钮坏了。
 *
 * 空值交给 `requiredName()`：两条规则同时挂在 `prop` 上，空着时只报一句必填，
 * 不会同时冒出「请填写」和「目录名不可用：不能为空」。
 */
export function entryNameRule(): FormItemRule {
	return {
		trigger: 'blur',
		validator: (_rule: unknown, value: string, callback: (error?: Error) => void) => {
			const text = typeof value === 'string' ? value.trim() : '';
			if (!text) {
				callback();
				return;
			}
			const checked = checkEntryName(text);
			if ('error' in checked) {
				callback(new Error(`目录名不可用：${checked.error}`));
				return;
			}
			callback();
		},
	};
}

/**
 * 重名：不许与**当前目录下已存在**的名字相同。
 *
 * `taken` 是取值函数而不是数组：它跟着「哪个根目录 / 哪个系列」变，
 * 规则对象在表单创建时就定下来了，传数组会一直比对第一批结果。
 *
 * 比较走 `isSameEntryName()`（NFKC + 小写）：Windows 文件名大小写不敏感，
 * `第 1 季` 与 `第 1 季` 打出来看着一样、大小写只差一个字母的英文名更常见。
 */
export function uniqueNameRule(label: string, taken: () => readonly string[], message?: string): FormItemRule {
	return {
		trigger: 'blur',
		validator: (_rule: unknown, value: string, callback: (error?: Error) => void) => {
			const text = typeof value === 'string' ? value.trim() : '';
			if (!text) {
				callback();
				return;
			}
			if (taken().some((name) => isSameEntryName(name, text))) {
				callback(new Error(message ?? `${label}已存在，请换一个`));
				return;
			}
			callback();
		},
	};
}

export interface DirectoryNameCheck {
	/**
	 * 磁盘上**已经存在**的名字。
	 *
	 * 命中就跳过合法性校验：名字能落在磁盘上，说明它当时能用。库里确实存在带全角 `？`
	 * 的目录名——按新名字的规则它「不合法」，但它就是用户已有的系列，拦下等于让用户无从下手。
	 */
	existing?: () => readonly string[];
	/** 存在但**不能当目标**的名字（例如有同名目录、却扫描不出系列），命中时给出专用提示 */
	blocked?: () => readonly string[];
	blockedMessage?: string;
}

/**
 * 目录名规则：先看「这个名字在磁盘上是什么」，再判合法性。
 *
 * 顺序不能反：库里既有名字优先于名称策略。否则「选中已有系列」会被自己拦下
 * （名字带全角问号、超长日文名都真实存在），用户看到的是「目录名不可用」。
 */
export function directoryNameRule(label: string, check: DirectoryNameCheck = {}): FormItemRule {
	return {
		trigger: 'blur',
		validator: (_rule: unknown, value: string, callback: (error?: Error) => void) => {
			const text = typeof value === 'string' ? value.trim() : '';
			if (!text) {
				callback();
				return;
			}
			if (check.blocked?.().some((name) => isSameEntryName(name, text))) {
				callback(new Error(check.blockedMessage ?? `${label}已存在，请换一个`));
				return;
			}
			if (check.existing?.().some((name) => isSameEntryName(name, text))) {
				callback();
				return;
			}
			const checked = checkEntryName(text);
			if ('error' in checked) {
				callback(new Error(`目录名不可用：${checked.error}`));
				return;
			}
			callback();
		},
	};
}
