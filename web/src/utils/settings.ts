import type { SettingsPatch, SettingsView } from '@/api/settings';
import type { DownloadEngineKind } from '~shared/download-defaults';
import { DEFAULT_MIKAN_BASE_URL, DEFAULT_MIKAN_CONCURRENCY, DEFAULT_MIKAN_TIMEOUT } from '~shared/download-defaults';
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

export interface DownloadFormValues {
	baseUrl: string;
	proxy: string;
	timeout: number;
	concurrency: number;
}

/** 下载器表单；`password` 空串 + `hasPassword` 表示「不改」 */
export interface EngineFormValues {
	kind: DownloadEngineKind;
	url: string;
	username: string;
	password: string;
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

export function downloadFormFrom(view: SettingsView | null): DownloadFormValues {
	return {
		baseUrl: view?.download.mikan.baseUrl ?? DEFAULT_MIKAN_BASE_URL,
		proxy: view?.download.mikan.proxy ?? '',
		timeout: view?.download.mikan.timeout ?? DEFAULT_MIKAN_TIMEOUT,
		concurrency: view?.download.mikan.concurrency ?? DEFAULT_MIKAN_CONCURRENCY,
	};
}

export function engineFormFrom(view: SettingsView | null): EngineFormValues {
	return {
		kind: view?.download.engine.kind ?? 'none',
		url: view?.download.engine.url ?? '',
		username: view?.download.engine.username ?? '',
		// 密码不回填：留空即「不改」，只有用户主动输入才提交
		password: '',
	};
}

/**
 * 下载器补丁。
 *
 * 密码这条与其它字段相反：**空串 = 不改**（服务端把缺省当「保留原值」，只有显式传空串才是清空），
 * 所以这里只在用户真的输入了内容时才带上 `password`；要清空得走 `clearEnginePassword`。
 * 地址结尾斜杠必须去掉——服务端保存时会去，留着会让「看起来没改」也提交一次。
 */
export function buildEnginePatch(
	current: SettingsView | null,
	form: EngineFormValues,
): NonNullable<NonNullable<SettingsPatch['download']>['engine']> {
	const patch: NonNullable<NonNullable<SettingsPatch['download']>['engine']> = {};
	if (!current) {
		return patch;
	}
	const engine = current.download.engine;
	if (form.kind !== engine.kind) {
		patch.kind = form.kind;
	}
	const url = form.url.trim().replace(/\/+$/, '');
	if (url !== engine.url) {
		patch.url = url;
	}
	if (form.username.trim() !== engine.username) {
		patch.username = form.username.trim();
	}
	if (form.password) {
		patch.password = form.password;
	}
	return patch;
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

/**
 * 下载分组的补丁。
 *
 * 基址的比较与提交都要**去结尾斜杠**：服务端保存时会去掉，留着会让「看起来没改」
 * 也被提交一次。清空输入框等于「恢复默认地址」，直接提交默认值而不是空串，
 * 免得多一条「空值由服务端兜底」的隐含路径。
 */
export function buildDownloadPatch(
	current: SettingsView | null,
	form: DownloadFormValues,
): NonNullable<NonNullable<SettingsPatch['download']>['mikan']> {
	const patch: NonNullable<NonNullable<SettingsPatch['download']>['mikan']> = {};
	if (!current) {
		return patch;
	}
	const baseUrl = form.baseUrl.trim().replace(/\/+$/, '') || DEFAULT_MIKAN_BASE_URL;
	assignIfChanged(patch, 'baseUrl', baseUrl, current.download.mikan.baseUrl);
	assignIfChanged(patch, 'proxy', form.proxy, current.download.mikan.proxy);
	assignIfChanged(patch, 'timeout', form.timeout, current.download.mikan.timeout);
	if (Number.isFinite(form.concurrency)) {
		assignIfChanged(patch, 'concurrency', form.concurrency, current.download.mikan.concurrency);
	}
	return patch;
}

function assignIfChanged<T extends object, K extends keyof T>(target: T, key: K, next: T[K], current: T[K]) {
	const normalized = typeof next === 'string' ? (next.trim() as T[K]) : next;
	if (normalized !== current) {
		target[key] = normalized;
	}
}
