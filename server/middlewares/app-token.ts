import type { Context, Middleware } from 'koa';
import { APP_TOKEN_COOKIE, APP_TOKEN_HEADER, isPairingPath } from '~shared/pairing';
import { Status } from '~shared/http-status';
import { ApiError } from '~server/src/error';
import { verifyToken } from '~server/src/pairing/store';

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
 */

const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

export function isLoopbackRequest(ctx: Context) {
	const address = ctx.request.socket.remoteAddress ?? '';
	return LOOPBACK_ADDRESSES.has(address);
}

export function readClientToken(ctx: Context) {
	return ctx.get(APP_TOKEN_HEADER) || ctx.cookies.get(APP_TOKEN_COOKIE) || '';
}

export function appToken(): Middleware {
	return async (ctx, next) => {
		const config = __APP_CONFIG__.pairing;
		if (!config.enabled) {
			return await next();
		}
		// 预检不带自定义头，拦下来浏览器就没有机会发真实请求
		if (ctx.method === 'OPTIONS' || isPairingPath(ctx.path) || isLoopbackRequest(ctx)) {
			return await next();
		}
		if (await verifyToken(readClientToken(ctx))) {
			return await next();
		}
		throw new ApiError(
			Status.Unauthorized,
			'本设备尚未配对：请先在播放器所在设备上查看配对码，并在客户端输入',
			'本设备尚未配对：请先在播放器所在设备上查看配对码，并在客户端输入',
		);
	};
}
