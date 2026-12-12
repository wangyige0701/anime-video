import type Koa from 'koa';
import { ServerRoot } from '~shared/server-route-config';
import { Status } from '~shared/http-status';
import { ApiError } from '~server/src/error';
import { isLocalRequest, isTrustProxyEnabled } from '~server/src/security/local-host';

/**
 * 本机专属操作的访问控制。
 *
 * 局域网设备（含已配对的手机）只应**读**片库、播放视频；凡是改动服务端数据的操作，
 * 都只能在运行服务的这台电脑上做。前端的入口已经按设备形态收掉了（`utils/device.ts`
 * 的 `usePcOnly`），但 UI 只是提示，真正的拦截放在这里，避免「绕过界面直接打接口」。
 *
 * 判定标准是「请求是不是从运行服务的这台电脑发出来的」，与配对码接口一致：
 *
 * - 回环地址：PC 浏览器用 `localhost` 打开时就是它；
 * - 本机网卡地址：同一台机器改用内网 IP 打开网页时，源地址是自己的网卡 IP，
 *   仍然是本机操作，不能因为换个地址写法就被拒。
 *
 * 手机走局域网进来，源地址是手机自己，两者都不命中，因此一律拒绝。
 */

const REJECT_MESSAGE = '该功能只能在运行服务的电脑上操作';
/** 开启反向代理后「回环」不再等于本机，提示要指向真正的解法 */
const PROXY_REJECT_MESSAGE = '反向代理已开启：写操作需要使用管理权限的设备（admin token）';

/** 地址判定与 Host 校验共用一套口径，避免两处对「本机」的理解分叉 */
export { isLocalRequest };

/**
 * 规则表：HTTP 方法 + 路径。
 *
 * 口径是「`/data` 下的写操作」：
 *
 * - `GET /data/**` 默认不拦：手机要浏览片库、拉 HLS 播放列表，读是它的正常用途；
 * - `PUT/POST/DELETE /data/**` 全拦：`/data` 下没有任何「手机自己产生」的数据。
 *   播放进度、收藏、历史都存在**设备本地**（前端 `storage` 的 IndexedDB / 原生 SQLite），
 *   不经服务端。所以这里的写操作全部属于片库管理：标题、简介、状态、上线时间、类型、
 *   图片排序、目录配置、刷新、合并，以及 AI / Bangumi 凭据与同步。
 *
 * **读接口需要管理权限时不要往这张表里加正则**：表只按方法 + 路径匹配，写进来之后
 * 「这条为什么需要权限」就被搬到了另一个文件，新接口也容易漏。用 `@AdminOnly()`
 * 在方法上声明（`server/decorators/admin-only.ts`），两者共用 `requireLocalOrAdmin()`。
 * 已经这样做的：`GET /data/settings`（回显 AI / Bangumi 配置）、`GET /data/library/roots`
 * 与 `/library/entries`（绝对目录与库结构）、`GET /data/series/:id/images`（.img 文件清单）、
 * `GET /data/images/unused`（清理扫描）。
 *
 * 路径带 `ServerRoot.DATA` 前缀，与控制器注册的前缀保持一致。
 */
const LOCAL_ONLY_RULES: Array<{ method: string; path: RegExp }> = [
	{ method: 'PUT', path: new RegExp(`^${ServerRoot.DATA}/`) },
	{ method: 'POST', path: new RegExp(`^${ServerRoot.DATA}/`) },
	{ method: 'DELETE', path: new RegExp(`^${ServerRoot.DATA}/`) },
];

/** 拆出来只为可测：中间件本身不承担规则判断以外的逻辑 */
export function isLocalOnlyRequest(method: string, path: string) {
	const upper = method.toUpperCase();
	return LOCAL_ONLY_RULES.some((rule) => rule.method === upper && rule.path.test(path));
}

/**
 * 必须注册在 `appToken()` 之后：先确认设备配过对，再谈这台设备能做什么。
 * 未配对的手机会被前一层挡掉，不会走到这里。
 *
 * 放行两类：本机（回环或本机网卡 IP），以及**用管理码配对**的局域网设备。
 * 后者是给部署在 NAS / 无头服务器上的场景留的——那台机器上没有浏览器，管理只能
 * 从另一台 PC 做。权限绑在 token 上而不是网段上，同网段没配对码的设备依然拿不到。
 */
export function localOnly(): Koa.Middleware {
	return async (ctx, next) => {
		if (!isLocalOnlyRequest(ctx.method, ctx.path)) {
			return await next();
		}
		return requireLocalOrAdmin(ctx, next);
	};
}

/**
 * 单个接口级别的同一道判定。
 *
 * 规则表管「`/data` 下的写操作一律拦」，但它按路径匹配：**新加的读接口不会自动被保护**，
 * 而且「这条接口是否需要管理权限」这个信息埋在一张远处的手写正则表里，改接口时很容易漏。
 * 需要精确授权的接口用 `@AdminOnly()`（`server/decorators/admin-only.ts`）就地声明，
 * 两者共用这一处判断，文案也保持一致。
 */
export async function requireLocalOrAdmin(ctx: Koa.Context, next: Koa.Next) {
	if (isLocalRequest(ctx) || ctx.state.pairingScope === 'admin') {
		return await next();
	}
	// 已配对的只读设备收到「只能在电脑上操作」会一头雾水，直接告诉它缺什么权限、怎么补
	const message =
		ctx.state.pairingScope === 'read'
			? '本设备是只读权限：请用管理码（pnpm server cli pair code --admin）重新配对后再操作'
			: isTrustProxyEnabled()
				? PROXY_REJECT_MESSAGE
				: REJECT_MESSAGE;
	throw new ApiError(Status.Forbidden, message, message);
}
