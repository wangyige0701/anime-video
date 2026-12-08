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
