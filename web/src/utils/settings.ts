import type { SettingsPatch, SettingsView } from '@/api/settings';
import {
	DEFAULT_AI_CONCURRENCY,
	DEFAULT_AI_TIMEOUT,
	DEFAULT_BANGUMI_CONCURRENCY,
	DEFAULT_BANGUMI_TIMEOUT,
} from '~shared/settings-limits';

/**
 * 设置页的表单状态与提交补丁。
 *
 * 只提交真正变化的字段：
 * - 用户没动过的字段不出现，避免把服务端刚归一化的值再写回去；
 * - 密钥必须是显式动作（保留 / 替换 / 清除），输入框永远不回填明文；
 * - 设置视图还没加载成功时返回空补丁，绝不能把空表单当成「用户清空了配置」。
 */
export interface AiFormValues {
	baseUrl: string;
	model: string;
	proxy: string;
	timeout: number;
	concurrency: number;
}

export interface BangumiFormValues {
	baseUrl: string;
	userAgent: string;
	proxy: string;
	timeout: number;
	concurrency: number;
}

/** `keep` 不改；`replace` 提交新值；`clear` 显式清空 */
export type ApiKeyIntent = { type: 'keep' } | { type: 'clear' } | { type: 'replace'; value: string };

export function aiFormFrom(view: SettingsView | null): AiFormValues {
	return {
		baseUrl: view?.ai.baseUrl ?? '',
		model: view?.ai.model ?? '',
		proxy: view?.ai.proxy ?? '',
		timeout: view?.ai.timeout ?? DEFAULT_AI_TIMEOUT,
		concurrency: view?.ai.concurrency ?? DEFAULT_AI_CONCURRENCY,
	};
}

export function bangumiFormFrom(view: SettingsView | null): BangumiFormValues {
	return {
		baseUrl: view?.bangumi.baseUrl ?? '',
		userAgent: view?.bangumi.userAgent ?? '',
		proxy: view?.bangumi.proxy ?? '',
		timeout: view?.bangumi.timeout ?? DEFAULT_BANGUMI_TIMEOUT,
		concurrency: view?.bangumi.concurrency ?? DEFAULT_BANGUMI_CONCURRENCY,
	};
}

export function buildAiPatch(
	current: SettingsView | null,
	form: AiFormValues,
	apiKey: ApiKeyIntent,
): NonNullable<SettingsPatch['ai']> {
	const patch: NonNullable<SettingsPatch['ai']> = {};
	if (!current) {
		return patch;
	}
	assignIfChanged(patch, 'baseUrl', form.baseUrl, current.ai.baseUrl);
	assignIfChanged(patch, 'model', form.model, current.ai.model);
	assignIfChanged(patch, 'proxy', form.proxy, current.ai.proxy);
	assignIfChanged(patch, 'timeout', form.timeout, current.ai.timeout);
	// 数字输入被清空时 v-model 可能是 undefined / null，不能当成「改成空值」提交——
	// 服务端只接受 1–16 的整数，提交非法值会整单被拒
	if (Number.isFinite(form.concurrency)) {
		assignIfChanged(patch, 'concurrency', form.concurrency, current.ai.concurrency);
	}

	if (apiKey.type === 'clear') {
		patch.apiKey = '';
	} else if (apiKey.type === 'replace') {
		const trimmed = apiKey.value.trim();
		// 空输入不提交：否则「点了替换但没填」会被当成清除
		if (trimmed) {
			patch.apiKey = trimmed;
		}
	}
	return patch;
}

export function buildBangumiPatch(
	current: SettingsView | null,
	form: BangumiFormValues,
): NonNullable<SettingsPatch['bangumi']> {
	const patch: NonNullable<SettingsPatch['bangumi']> = {};
	if (!current) {
		return patch;
	}
	assignIfChanged(patch, 'baseUrl', form.baseUrl, current.bangumi.baseUrl);
	assignIfChanged(patch, 'userAgent', form.userAgent, current.bangumi.userAgent);
	assignIfChanged(patch, 'proxy', form.proxy, current.bangumi.proxy);
	assignIfChanged(patch, 'timeout', form.timeout, current.bangumi.timeout);
	if (Number.isFinite(form.concurrency)) {
		assignIfChanged(patch, 'concurrency', form.concurrency, current.bangumi.concurrency);
	}
	return patch;
}

function assignIfChanged<T extends object, K extends keyof T>(target: T, key: K, next: T[K], current: T[K]) {
	const normalized = typeof next === 'string' ? (next.trim() as T[K]) : next;
	if (normalized !== current) {
		target[key] = normalized;
	}
}
