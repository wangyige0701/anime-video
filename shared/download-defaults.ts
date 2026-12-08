/**
 * 下载源（蜜柑）的默认值与域名白名单。
 *
 * 为什么放在 `shared/` 而不是 `config.yaml`：下载源是「这个人用哪个站」，不是「这台机器
 * 怎么跑」，与 Bangumi / AI 一样属于用户设置。`config.yaml` 随安装包分发、升级会被覆盖，
 * 把它放进去等于每次升级重置用户的选择。
 *
 * 服务端归一化、参数校验、设置页默认值三处都引用这一份，避免改默认域名时漏掉某一边。
 */

/** 国内可直连的默认域名；海外环境可切 `https://mikanani.me` */
export const DEFAULT_MIKAN_BASE_URL = 'https://mikanime.tv';

/**
 * 允许的蜜柑域名白名单。
 *
 * `baseUrl` 会拼成真实请求地址，放开任意域名就等于给接口一个 SSRF 跳板
 * （内网地址、`file:` 之类）。需要更多镜像时**往这里加**，而不是放宽校验。
 */
export const MIKAN_ALLOWED_HOSTS = ['mikanime.tv', 'mikanani.me'] as const;

export const DEFAULT_MIKAN_TIMEOUT = 15000;
export const DEFAULT_MIKAN_CONCURRENCY = 2;

/**
 * 基址归一化：去首尾空白与结尾斜杠，空值回落默认域名。
 *
 * 空字符串的语义是**恢复默认**，不是「清空成不可用」——地址为空时搜索必然失败，
 * 与其把这种状态存进设置，不如保存时就直接写成默认值。
 */
export function normalizeMikanBaseUrl(value?: string | null): string {
	const trimmed = (value ?? '').trim().replace(/\/+$/, '');
	return trimmed || DEFAULT_MIKAN_BASE_URL;
}

/**
 * 校验基址是否可用：只接受 `https`、只允许 origin（不带路径与端口）、host 必须在白名单。
 *
 * 白名单用**精确 host** 比较：`mikanime.tv.example.com` 这类前缀伪装不该被放行。
 */
export function isAllowedMikanBaseUrl(value: string): boolean {
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		return false;
	}
	if (url.protocol !== 'https:') {
		return false;
	}
	if (url.port || (url.pathname !== '/' && url.pathname !== '')) {
		return false;
	}
	if (url.search || url.hash) {
		return false;
	}
	return isAllowedMikanHost(url.hostname);
}

/**
 * host 是否属于蜜柑。
 *
 * RSS 里拿到的链接不能当可信输入：镜像被投毒、或者页面里塞了外站链接时，
 * 解析阶段就要按白名单把它们剔掉，不能让它们进到「按 hash 拼地址」那一步。
 */
export function isAllowedMikanHost(hostname: string): boolean {
	return (MIKAN_ALLOWED_HOSTS as readonly string[]).includes(hostname.toLowerCase());
}

/** 从基址取 host（日志与探测结果只暴露 host，不回显完整配置） */
export function mikanHostOf(baseUrl: string): string {
	try {
		return new URL(baseUrl).host;
	} catch {
		return '';
	}
}

/**
 * 可选下载引擎。
 *
 * 默认 `none`：服务端不装作有下载能力。没有引擎时前端只给「复制磁力 / 迅雷下载」，
 * 按钮不渲染而不是点了才报错。`none` 仍是合法取值，用于「先填了地址又想关掉」。
 */
export const DOWNLOAD_ENGINE_KINDS = ['none', 'qbittorrent', 'aria2'] as const;

export type DownloadEngineKind = (typeof DOWNLOAD_ENGINE_KINDS)[number];

export function isDownloadEngineKind(value: unknown): value is DownloadEngineKind {
	return typeof value === 'string' && (DOWNLOAD_ENGINE_KINDS as readonly string[]).includes(value);
}

/**
 * 引擎地址校验。
 *
 * 与蜜柑不同，这里**不限制 host**：下载器就在用户自己的机器或局域网里
 * （`http://127.0.0.1:8080`、`http://192.168.1.5:6800`），钉死白名单等于不可用。
 * 但三条仍然固定：
 *
 * - 只允许 http(s)：`file:`、`gopher:` 之类是给本机开洞；
 * - 不允许内嵌 `user:pass@`：凭据有独立字段，写进 URL 会随日志与错误信息外泄；
 * - 不带路径/查询：适配器自己拼 `/api/v2`、`/jsonrpc`，带上就等于让用户改协议。
 *
 * 这条校验的信任前提是「本机管理员才能改设置」，与 `localOnly` 是同一层边界。
 */
export function isAllowedEngineUrl(value: string): boolean {
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		return false;
	}
	if (url.protocol !== 'http:' && url.protocol !== 'https:') {
		return false;
	}
	if (url.username || url.password) {
		return false;
	}
	return (url.pathname === '/' || url.pathname === '') && !url.search && !url.hash;
}

/** 地址归一化：去首尾空白与结尾斜杠；空串表示「还没配」 */
export function normalizeEngineUrl(value?: string | null): string {
	return (value ?? '').trim().replace(/\/+$/, '');
}

/** 从引擎地址取 host:port（日志与探测结果只暴露这一层） */
export function engineHostOf(url: string): string {
	try {
		return new URL(url).host;
	} catch {
		return '';
	}
}
