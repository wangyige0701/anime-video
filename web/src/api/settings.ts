import { AxiosRequest } from 'axios-useful';
import { ServerRoot } from '~shared/server-route-config';
import type { DownloadEngineKind } from '~shared/download-defaults';
import { API } from '@/api';

/**
 * 用户设置接口。
 *
 * 密钥永不回填明文：服务端只给 `hasApiKey` 与尾部四位的掩码，页面据此显示「已设置 ****abcd」，
 * 保存时也只在用户主动点「替换」后才提交新值。
 */
export interface AiSettingsView {
	baseUrl: string;
	model: string;
	proxy: string;
	timeout: number;
	/** 同时发给模型服务的请求数上限 */
	concurrency: number;
	hasApiKey: boolean;
	apiKeyMasked: string;
	configured: boolean;
}

export interface BangumiSettingsView {
	baseUrl: string;
	userAgent: string;
	proxy: string;
	timeout: number;
	/** 同时发给 Bangumi 的请求数上限 */
	concurrency: number;
	configured: boolean;
}

/** 下载源（蜜柑）。没有 `configured`：总有默认域名，不存在「未配置不可用」的状态 */
export interface MikanSettingsView {
	baseUrl: string;
	proxy: string;
	timeout: number;
	concurrency: number;
}

/**
 * 下载器（qBittorrent / aria2）。
 *
 * 密码只回显尾部四位；`configured` 只看「选了类型且填了地址」，密码对不对由「测试连接」回答。
 */
export interface DownloadEngineSettingsView {
	kind: DownloadEngineKind;
	url: string;
	username: string;
	hasPassword: boolean;
	passwordMasked: string;
	configured: boolean;
}

export interface SettingsView {
	ai: AiSettingsView;
	bangumi: BangumiSettingsView;
	download: { mikan: MikanSettingsView; engine: DownloadEngineSettingsView };
	/** AI 与 Bangumi 都可用时同步入口才展示 */
	syncAvailable: boolean;
}

/** 字段缺省表示不修改；`apiKey: ''` 表示清空 */
export interface SettingsPatch {
	ai?: {
		baseUrl?: string;
		apiKey?: string;
		model?: string;
		proxy?: string;
		timeout?: number;
		concurrency?: number;
	};
	bangumi?: {
		baseUrl?: string;
		userAgent?: string;
		proxy?: string;
		timeout?: number;
		concurrency?: number;
	};
	download?: {
		mikan?: {
			/** 空串表示恢复默认域名（服务端落盘时写成默认值） */
			baseUrl?: string;
			proxy?: string;
			timeout?: number;
			concurrency?: number;
		};
		/** 密码缺省 = 不改，`''` = 清空 */
		engine?: {
			kind?: DownloadEngineKind;
			url?: string;
			username?: string;
			password?: string;
		};
	};
}

export interface ProbeResult {
	ok: boolean;
	latencyMs: number;
	detail: string;
	/** 上游状态码与 host，蜜柑探测会带上（Bangumi / AI 不返回） */
	status?: number;
	host?: string;
}

const SETTINGS_URL = `${ServerRoot.DATA}/settings`;

export function getSettings() {
	return API.get<any, SettingsView>(SETTINGS_URL, {
		retry: {
			count: 2,
			delay: 500,
		},
	});
}

export function saveSettings(patch: SettingsPatch) {
	return API.put<any, SettingsView>(SETTINGS_URL, patch, {
		single: {
			type: AxiosRequest.Single.PREV,
		},
	});
}

/** 探测当前已保存的 AI 配置；页面上的未保存改动不参与 */
export function probeAiSettings() {
	return API.post<any, ProbeResult>(`${SETTINGS_URL}/ai/probe`, null, {});
}

export function probeBangumiSettings() {
	return API.post<any, ProbeResult>(`${SETTINGS_URL}/bangumi/probe`, null, {});
}

/** 探测已保存的蜜柑配置（域名 + 代理）；未保存的编辑不参与 */
export function probeDownloadSettings() {
	return API.post<any, ProbeResult>(`${SETTINGS_URL}/download/probe`, null, {});
}

/** 探测下载器：会真的登录一次，因此地址、用户名、密码三项一起验 */
export function probeDownloadEngineSettings() {
	return API.post<any, ProbeResult>(`${SETTINGS_URL}/download/engine/probe`, null, {});
}
