import type { Context, Middleware } from 'koa';
import { APP_TOKEN_COOKIE, APP_TOKEN_HEADER, PAIRING_ROOT, isPairingPath } from '~shared/pairing';
import { Status } from '~shared/http-status';
import { ApiError } from '~server/src/error';
import { verifyTokenScope } from '~server/src/pairing/store';
import { clientAddress, isLoopbackRequest } from '~server/src/security/local-host';

/**
 * 设备配对校验。
 *
 * 与 CSRF 是两层不同的防护，互不替代：
 *
 * - CSRF 防的是「别的站点借你的浏览器发请求」，靠来源与令牌；
 * - 这一层防的是「同网段里没配对过的设备直接翻你的片库」，靠长期 token。
 *
 * 本机访问（回环地址）始终放行：PC 上的浏览器就是使用者本人，要求它先配对属于多余的
 * 一道门；手机、平板走局域网地址进来，才需要 token。
 *
 * 配对相关路径本身不校验 token（还没配对哪来的 token），由控制器校验一次性配对码。
 *
 * `pairing.enabled` 为 false **不等于**对局域网开放。这里原先写的是「关闭就直接 `next()`」，
 * 效果是同网段任何人都能读写全部数据——一个为了「不想用配对」而设的开关，实际把服务
 * 变成了无鉴权的局域网共享盘。现在的语义是「是否允许局域网设备访问」：关掉之后只有
 * 本机能用，局域网一律 403。
 */

/** 关闭局域网访问时的拒绝文案 */
const DISABLED_MESSAGE = '该服务未在运行它的电脑上开放局域网访问';

/** 配对状态查询：客户端要靠它判断「这台机器是不是不需要配对」，关闭时也要能读到 */
const STATUS_PATH = `${PAIRING_ROOT}/status`;

export function readClientToken(ctx: Context) {
	return ctx.get(APP_TOKEN_HEADER) || ctx.cookies.get(APP_TOKEN_COOKIE) || '';
}

export function appToken(): Middleware {
	return async (ctx, next) => {
		// 预检不带自定义头，拦下来浏览器就没有机会发真实请求
		if (ctx.method === 'OPTIONS' || isLoopbackRequest(ctx)) {
			return await next();
		}
		if (!__APP_CONFIG__.pairing.enabled) {
			if (ctx.path === STATUS_PATH) {
				return await next();
			}
			throw new ApiError(Status.Forbidden, DISABLED_MESSAGE, DISABLED_MESSAGE);
		}
		if (isPairingPath(ctx.path)) {
			return await next();
		}
		const scope = await verifyTokenScope(readClientToken(ctx), clientAddress(ctx));
		if (scope) {
			// 权限交给后面的 `localOnly()`：管理码配对的设备可以改服务端数据
			ctx.state.pairingScope = scope;
			return await next();
		}
		throw new ApiError(
			Status.Unauthorized,
			'本设备尚未配对：请先在播放器所在设备上查看配对码，并在客户端输入',
			'本设备尚未配对：请先在播放器所在设备上查看配对码，并在客户端输入',
		);
	};
}
