/**
 * 局域网发现与配对的跨端约定。
 *
 * 三样东西必须两端一致：探测包的固定内容、token 的两种承载方式、配对相关路径。
 * 本文件不依赖 Node 与浏览器 API，服务端、安卓壳可以共用。
 */

/** 发现探测包：固定字符串比 JSON 省一次解析，壳里可以直接硬编码 */
export const DISCOVERY_PROBE = 'ANIME_VIDEO_DISCOVER/1';

/** 配对成功后客户端回传的请求头；原生壳与非浏览器客户端使用 */
export const APP_TOKEN_HEADER = 'x-app-token';

/**
 * 浏览器侧的承载方式：同站 cookie。
 *
 * cookie 不区分端口，因此配对时种在 API 上的这一份会自动带给 Web 页面所在的端口；
 * `HttpOnly` 让页面脚本读不到，`SameSite=Strict` 让跨站请求根本带不上——
 * 与 CSRF 的来源校验形成两层，互不依赖。
 */
export const APP_TOKEN_COOKIE = 'anime-video-token';

/** 配对码位数 */
export const PAIRING_CODE_LENGTH = 6;

/**
 * 设备权限。
 *
 * - `read`：浏览片库、播放、读接口（手机就是这个档位）；
 * - `admin`：额外允许修改服务端数据——片库字段、刷新、合并、AI / Bangumi 配置。
 *
 * 权限由**配对码**决定，不能由设备自己声明：只读码产出只读 token，管理码
 * （`pnpm server cli pair code --admin`）产出管理 token。这样局域网里没有配对码的人
 * 无法通过改请求参数把自己升成管理员。
 */
export type PairingScope = 'read' | 'admin';

/** 配对相关路径；这些路径不走 token 与 CSRF 校验，由控制器自己校验配对码 */
export const PAIRING_ROOT = '/pair';

export function isPairingPath(path: string) {
	return path === PAIRING_ROOT || path.startsWith(`${PAIRING_ROOT}/`);
}
