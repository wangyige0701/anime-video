import type { Context, Middleware } from 'koa';
import { networkInterfaces } from 'node:os';
import { ServerRoot } from '~shared/server-route-config';
import { Status } from '~shared/http-status';
import { ApiError } from '~server/src/error';

/**
 * 本机专属操作的访问控制。
 *
 * 手机上不该出现的能力有三类：查看一次性配对码、填写 AI / Bangumi 凭据、发起
 * Bangumi 数据同步。前端的入口已经按设备形态收掉了（`utils/device.ts` 的
 * `usePcOnly`），但 UI 只是提示，真正的拦截放在这里，避免「绕过界面直接打接口」。
 *
 * 判定标准是「请求是不是从运行服务的这台电脑发出来的」，与配对码接口一致：
 *
 * - 回环地址：PC 浏览器用 `localhost` 打开时就是它；
 * - 本机网卡地址：同一台机器改用内网 IP 打开网页时，源地址是自己的网卡 IP，
 *   仍然是本机操作，不能因为换个地址写法就被拒。
 *
 * 手机走局域网进来，源地址是手机自己，两者都不命中，因此一律拒绝。
 */

const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

const REJECT_MESSAGE = '该功能只能在运行服务的电脑上操作';

/**
 * 规则表：HTTP 方法 + 路径。
 *
 * 只列与「AI 接口 / Bangumi」相关的接口，业务数据（片库、集数、播放进度）不在其中：
 * 读写设置、连通性探测、Bangumi 三段式同步。只读的 `GET /settings` 也拦，
 * 因为它回显的就是这两组配置（密钥虽已脱敏，模型名、代理地址、Bangumi 用户名都还在）。
 *
 * 路径带 `ServerRoot.DATA` 前缀，与控制器注册的前缀保持一致。
 */
const LOCAL_ONLY_RULES: Array<{ method: string; path: RegExp }> = [
	{ method: 'GET', path: new RegExp(`^${ServerRoot.DATA}/settings$`) },
	{ method: 'PUT', path: new RegExp(`^${ServerRoot.DATA}/settings$`) },
	{ method: 'POST', path: new RegExp(`^${ServerRoot.DATA}/settings/(ai|bangumi)/probe$`) },
	{ method: 'POST', path: new RegExp(`^${ServerRoot.DATA}/series/[^/]+/bangumi/(match|preview|apply)$`) },
];

/** 拆出来只为可测：中间件本身不承担规则判断以外的逻辑 */
export function isLocalOnlyRequest(method: string, path: string) {
	const upper = method.toUpperCase();
	return LOCAL_ONLY_RULES.some((rule) => rule.method === upper && rule.path.test(path));
}

/** 本机网卡上的 IPv4；不分请求缓存，网卡变化只在启动期，重复计算可以忽略 */
function localIPv4Addresses() {
	const addresses: string[] = [];
	for (const entries of Object.values(networkInterfaces())) {
		for (const entry of entries ?? []) {
			if (entry.family === 'IPv4' && !entry.internal) {
				addresses.push(entry.address);
			}
		}
	}
	return addresses;
}

export function isLocalRequest(ctx: Context) {
	const address = ctx.request.socket.remoteAddress ?? '';
	if (LOOPBACK_ADDRESSES.has(address)) {
		return true;
	}
	// 双栈监听时 IPv4 客户端可能以 `::ffff:192.168.1.5` 的形式出现
	const ipv4 = address.startsWith('::ffff:') ? address.slice(7) : address;
	return localIPv4Addresses().includes(ipv4);
}

/**
 * 必须注册在 `appToken()` 之后：先确认设备配过对，再谈这台设备能做什么。
 * 未配对的手机会被前一层挡掉，不会走到这里。
 */
export function localOnly(): Middleware {
	return async (ctx, next) => {
		if (!isLocalOnlyRequest(ctx.method, ctx.path) || isLocalRequest(ctx)) {
			return await next();
		}
		throw new ApiError(Status.Forbidden, REJECT_MESSAGE, REJECT_MESSAGE);
	};
}
