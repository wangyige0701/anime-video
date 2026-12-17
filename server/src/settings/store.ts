/**
 * 用户设置的存储与读写。
 *
 * 为什么单独一份文件而不是写进 `config.yaml`：`config.yaml` 随程序分发，仓库开源、
 * 安装目录通常只读、升级时会被覆盖，任何个人凭据放进去都等于公开。用户设置只描述
 * 「这个人用什么服务」，因此与目录白名单一样落在应用数据目录：桌面端是系统用户目录，
 * 直接运行 server 项目时是服务目录，开发态不会覆盖已安装应用的凭据。
 *
 * 与媒体数据的边界：`.video.json` 是「库」的元数据（目录变化会重建），这里是「人」的偏好，
 * 两者生命周期不同，不混存。
 */
import { isUndefined } from '@wang-yige/utils';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Data } from '~server/data/data';
import { getDataDirectory } from '~server/src/utils/user-data-dir';
import { restrictFileToOwner } from '~server/src/utils/private-file';
import {
	DEFAULT_MIKAN_BASE_URL,
	DEFAULT_MIKAN_CONCURRENCY,
	DEFAULT_MIKAN_TIMEOUT,
	isAllowedEngineUrl,
	isDownloadEngineKind,
	normalizeEngineUrl,
	normalizeMikanBaseUrl,
	type DownloadEngineKind,
} from '~shared/download-defaults';
import {
	CONCURRENCY_MAX,
	CONCURRENCY_MIN,
	DEFAULT_AI_CONCURRENCY,
	DEFAULT_AI_TIMEOUT,
	DEFAULT_BANGUMI_CONCURRENCY,
	DEFAULT_BANGUMI_TIMEOUT,
} from '~shared/settings-limits';
import { APP_USER_AGENT } from '~shared/user-agent';

export interface AiSettings {
	baseUrl: string;
	apiKey: string;
	model: string;
	proxy: string;
	timeout: number;
	/** 同时发给模型服务的请求数上限 */
	concurrency: number;
}

export interface BangumiSettings {
	baseUrl: string;
	userAgent: string;
	proxy: string;
	timeout: number;
	/** 同时发给 Bangumi 的请求数上限 */
	concurrency: number;
}

/**
 * 可选下载引擎（qBittorrent / aria2）。
 *
 * 默认 `kind: 'none'`——服务不假装有下载能力，前端据此不渲染「交给下载器」。
 * 凭据只存这里：`url` 会随日志与错误信息出现，因此不允许内嵌用户名密码
 * （校验见 `isAllowedEngineUrl()`），账号走独立字段。
 */
export interface DownloadEngineSettings {
	kind: DownloadEngineKind;
	/** 下载器地址；空串表示还没配。允许 http（下载器通常在本机或局域网） */
	url: string;
	username: string;
	password: string;
}

/**
 * 下载源（蜜柑）设置。
 *
 * `proxy` 与 `bangumi.proxy` / `ai.proxy` **互不继承**：三个服务的出网路径彼此独立，
 * 换一个不会影响另一个；空串是「直连」，不是「回落到别的代理」。
 */
export interface DownloadSettings {
	mikan: {
		/** 基址；空值在写入与读取时都会归一化成默认域名 */
		baseUrl: string;
		proxy: string;
		timeout: number;
		/** 同时发给蜜柑的请求数上限 */
		concurrency: number;
	};
	engine: DownloadEngineSettings;
}

export interface AppSettings {
	version: number;
	ai: AiSettings;
	bangumi: BangumiSettings;
	download: DownloadSettings;
}

/** 字段均为 `undefined` 表示不修改；空字符串表示清空 */
export interface SettingsPatch {
	ai?: Partial<AiSettings>;
	bangumi?: Partial<BangumiSettings>;
	download?: {
		mikan?: Partial<DownloadSettings['mikan']>;
		engine?: Partial<DownloadEngineSettings>;
	};
}

export interface SettingsView {
	ai: Omit<AiSettings, 'apiKey'> & { hasApiKey: boolean; apiKeyMasked: string; configured: boolean };
	bangumi: BangumiSettings & { configured: boolean };
	/** 不加 `configured`：下载源总有默认域名，不存在「未配置不可用」的状态 */
	download: {
		mikan: DownloadSettings['mikan'];
		/** 引擎密码同样只回显尾部四位，明文不出服务端 */
		engine: Omit<DownloadEngineSettings, 'password'> & {
			hasPassword: boolean;
			passwordMasked: string;
			configured: boolean;
		};
	};
	/** 同步功能同时依赖 Bangumi 与 AI，任一未配置时前端不展示入口 */
	syncAvailable: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
	version: 1,
	ai: {
		baseUrl: '',
		apiKey: '',
		model: '',
		proxy: '',
		timeout: DEFAULT_AI_TIMEOUT,
		concurrency: DEFAULT_AI_CONCURRENCY,
	},
	bangumi: {
		baseUrl: 'https://api.bgm.tv',
		// 与所有出网请求的默认 UA 同源（`integrations/http.ts` 注入），不要另写一份字面量
		userAgent: APP_USER_AGENT,
		proxy: '',
		timeout: DEFAULT_BANGUMI_TIMEOUT,
		concurrency: DEFAULT_BANGUMI_CONCURRENCY,
	},
	download: {
		mikan: {
			baseUrl: DEFAULT_MIKAN_BASE_URL,
			proxy: '',
			timeout: DEFAULT_MIKAN_TIMEOUT,
			concurrency: DEFAULT_MIKAN_CONCURRENCY,
		},
		engine: {
			kind: 'none',
			url: '',
			username: '',
			password: '',
		},
	},
};

/**
 * 并发数归一化。
 *
 * 手改 `settings.json` 可能写出 0、负数或小数，配置解析与设置页必须用同一套边界，
 * 否则会出现「页面显示 3、实际按 0 跑」的错位。
 */
export function normalizeConcurrency(value: unknown, fallback: number) {
	if (typeof value !== 'number' || !Number.isFinite(value)) {
		return fallback;
	}
	return Math.min(CONCURRENCY_MAX, Math.max(CONCURRENCY_MIN, Math.floor(value)));
}

const SETTINGS_FILE_NAME = 'settings.json';

export function getSettingsFile() {
	return path.join(getDataDirectory(), SETTINGS_FILE_NAME);
}

async function getStore() {
	await fs.mkdir(getDataDirectory(), { recursive: true });
	return Data.instance<AppSettings>(getSettingsFile(), structuredClone(DEFAULT_SETTINGS));
}

/**
 * 进程内快照。
 *
 * 设置只通过接口修改，因此写入后由本模块自己更新快照，读取方不需要关心缓存失效；
 * 手工编辑 `settings.json` 不会热加载，需要重启服务。
 */
let snapshot: AppSettings | null = null;

/**
 * 文件权限是否已在本进程内收紧过一次。
 *
 * 老版本写下的 `settings.json` 是继承 ACL（同机其它账户可读），升级后第一次读到就收紧，
 * 不必等用户再点一次「保存」。失败也标记为已处理：这类文件通常在不支持 ACL 的卷上，
 * 每次读设置都重试一次 `icacls` 只是白花 3 秒。
 */
let permissionsRestricted = false;

async function restrictSettingsFile() {
	if (permissionsRestricted) {
		return;
	}
	permissionsRestricted = true;
	await restrictFileToOwner(getSettingsFile());
}

export function clearSettingsCache() {
	snapshot = null;
}

/** 读取设置；缺失或字段不全时按默认值补齐，保证老文件升级后仍可用 */
export async function readSettings(): Promise<AppSettings> {
	if (snapshot) {
		return snapshot;
	}
	const store = await getStore();
	snapshot = normalize(await store.read());
	// 首次读到即收紧：文件里是 AI 密钥与下载器密码，不该对同机其它账户可读
	await restrictSettingsFile();
	return snapshot;
}

/**
 * 按补丁更新设置并落盘。
 *
 * 与「标题空值恢复默认」的约定相反：这里空字符串就是清空，调用方必须显式传 `''`，
 * 不能因为字段缺省就把密钥抹掉。
 */
export async function updateSettings(patch: SettingsPatch): Promise<AppSettings> {
	const store = await getStore();
	const raw = await store.read();
	const next = clone(await readSettings());

	applyPatch(next.ai, patch.ai);
	applyPatch(next.bangumi, patch.bangumi);
	applyPatch(next.download.mikan, patch.download?.mikan);
	applyPatch(next.download.engine, patch.download?.engine);
	// 补丁可能把基址写成空串（「恢复默认地址」的语义）：写入时就落成默认域名，
	// 不让文件里留下「地址为空所以永远搜不到」的半残状态
	next.download = normalizeDownload(next.download);

	// 整体替换子对象：老文件可能缺字段，逐键赋值会留下默认值以外的脏数据
	Object.assign(raw, next);
	await store.flush();
	// 落盘是「写临时文件 → rename」，新文件的 ACL/mode 回到默认值，每次保存后都要再收紧一次
	await restrictFileToOwner(getSettingsFile());

	snapshot = next;
	return snapshot;
}

/** 对外的脱敏视图：密钥只回显尾部四位，明文永不出网 */
export function toSettingsView(settings: AppSettings): SettingsView {
	const aiConfigured = isAiConfigured(settings);
	const bangumiConfigured = isBangumiConfigured(settings);
	return {
		ai: {
			baseUrl: settings.ai.baseUrl,
			model: settings.ai.model,
			proxy: settings.ai.proxy,
			timeout: settings.ai.timeout,
			concurrency: settings.ai.concurrency,
			hasApiKey: Boolean(settings.ai.apiKey),
			apiKeyMasked: maskSecret(settings.ai.apiKey),
			configured: aiConfigured,
		},
		bangumi: {
			...settings.bangumi,
			configured: bangumiConfigured,
		},
		download: {
			mikan: settings.download.mikan,
			engine: {
				kind: settings.download.engine.kind,
				url: settings.download.engine.url,
				username: settings.download.engine.username,
				hasPassword: Boolean(settings.download.engine.password),
				passwordMasked: maskSecret(settings.download.engine.password),
				configured: isDownloadEngineConfigured(settings),
			},
		},
		syncAvailable: aiConfigured && bangumiConfigured,
	};
}

/** AI 三项缺一不可；只填地址不填密钥时发出去必然是 401，不如提前判定不可用 */
export function isAiConfigured(settings: AppSettings) {
	return Boolean(settings.ai.baseUrl && settings.ai.apiKey && settings.ai.model);
}

export function isBangumiConfigured(settings: AppSettings) {
	return Boolean(settings.bangumi.baseUrl);
}

/**
 * 下载引擎是否可用。
 *
 * 只看「选了引擎且填了地址」：用户名密码可以为空（qB 允许免密登录、aria2 允许不开 secret），
 * 密码对不对由「测试连接」回答，不在这里猜。
 */
export function isDownloadEngineConfigured(settings: AppSettings) {
	const engine = settings.download.engine;
	return engine.kind !== 'none' && Boolean(engine.url);
}

function maskSecret(secret: string) {
	if (!secret) {
		return '';
	}
	return secret.length > 8 ? `****${secret.slice(-4)}` : '****';
}

function applyPatch<T extends object>(target: T, patch: Partial<T> | undefined) {
	if (!patch) {
		return;
	}
	for (const [key, value] of Object.entries(patch)) {
		if (isUndefined(value)) {
			continue;
		}
		(target as Record<string, unknown>)[key] = value;
	}
}

function normalize(raw: unknown): AppSettings {
	const source = (raw ?? {}) as Partial<AppSettings>;
	const ai = { ...DEFAULT_SETTINGS.ai, ...pickKnownFields(source.ai, DEFAULT_SETTINGS.ai) };
	const bangumi = { ...DEFAULT_SETTINGS.bangumi, ...pickKnownFields(source.bangumi, DEFAULT_SETTINGS.bangumi) };
	ai.concurrency = normalizeConcurrency(ai.concurrency, DEFAULT_SETTINGS.ai.concurrency);
	bangumi.concurrency = normalizeConcurrency(bangumi.concurrency, DEFAULT_SETTINGS.bangumi.concurrency);
	const download = normalizeDownload(source.download);
	return { version: DEFAULT_SETTINGS.version, ai, bangumi, download };
}

/**
 * 下载段的归一化。
 *
 * 手改 `settings.json` 可能写出空基址、0 超时或字符串数字，这里一次性兜住：
 * - 基址：空值/纯空白 → 默认域名，结尾斜杠一律去掉（拼接时不再关心双斜杠）；
 * - 超时：非正数 → 默认值（0 会让请求一发出就超时）；
 * - 并发：与非并发字段同一套夹取；
 * - 引擎：未知 `kind` → `none`（拼错的枚举值不该让服务按某个引擎去发请求），
 *   非 http(s) 地址 → 空串（等同未配置），密码保持原样不 trim（首尾空格可能是密码本身）。
 */
function normalizeDownload(raw: Partial<DownloadSettings> | undefined): DownloadSettings {
	const defaults = DEFAULT_SETTINGS.download.mikan;
	const mikan = { ...defaults, ...pickKnownFields(raw?.mikan, defaults) };
	mikan.baseUrl = normalizeMikanBaseUrl(mikan.baseUrl);
	mikan.proxy = mikan.proxy.trim();
	mikan.timeout = normalizeTimeout(mikan.timeout, defaults.timeout);
	mikan.concurrency = normalizeConcurrency(mikan.concurrency, defaults.concurrency);

	const engineDefaults = DEFAULT_SETTINGS.download.engine;
	const source = raw?.engine as Partial<DownloadEngineSettings> | undefined;
	const rawUrl = typeof source?.url === 'string' ? normalizeEngineUrl(source.url) : '';
	const engine: DownloadEngineSettings = {
		kind: isDownloadEngineKind(source?.kind) ? source.kind : engineDefaults.kind,
		// 手改文件写出 `file:` 之类时按「未配置」处理：这个地址会被拼成真实请求，
		// 只靠接口校验挡不住绕过接口的直接写盘
		url: rawUrl && isAllowedEngineUrl(rawUrl) ? rawUrl : '',
		username: typeof source?.username === 'string' ? source.username.trim() : '',
		password: typeof source?.password === 'string' ? source.password : '',
	};
	return { mikan, engine };
}

/** 手改文件可能把超时写成 0、负数或非数字，统一回退默认值 */
export function normalizeTimeout(value: unknown, fallback: number) {
	if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
		return fallback;
	}
	return Math.floor(value);
}

/** 只接受与默认值同类型的字段，避免手改文件把数字写成字符串后带崩请求 */
function pickKnownFields<T extends object>(source: Partial<T> | undefined, defaults: T): Partial<T> {
	const result: Record<string, unknown> = {};
	if (!source) {
		return result as Partial<T>;
	}
	for (const [key, defaultValue] of Object.entries(defaults)) {
		const value = (source as Record<string, unknown>)[key];
		if (typeof value === typeof defaultValue) {
			result[key] = typeof value === 'string' ? value.trim() : value;
		}
	}
	return result as Partial<T>;
}

function clone<T>(value: T): T {
	return JSON.parse(JSON.stringify(value)) as T;
}
