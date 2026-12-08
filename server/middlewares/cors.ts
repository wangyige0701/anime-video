import type { Middleware } from 'koa';
import { Status } from '~shared/http-status';
import { CSRF_HEADER } from '~shared/csrf';
import { APP_TOKEN_HEADER } from '~shared/pairing';
import { isAllowedSource } from '~server/src/security/csrf';

/**
 * CORS：只回显"与 API 同主机"的来源。
 *
 * 为什么不用路由级 `@Cors()`：装饰器只能写死一个 `origin`，而这里要同时支持
 * `localhost`、局域网 IP 与开发端口（5173），只能按请求动态回显。
 *
 * 判定直接复用 CSRF 的 `isAllowedSource()`，让两层规则保持同一个答案：
 * 能读到响应的来源，恰好就是能发起写请求的来源。跨站页面拿不到
 * `Access-Control-Allow-Origin`，既读不到 GET 结果，写请求也会被 CSRF 拦下。
 */
const ALLOW_METHODS = 'GET,HEAD,PUT,POST,DELETE,PATCH,OPTIONS';
/** 预检结果缓存 10 分钟：够短，改端口后不至于长时间失效 */
const MAX_AGE = '600';

export function cors(): Middleware {
	return async (ctx, next) => {
		const origin = ctx.get('origin');
		if (!origin || !isAllowedSource(origin, ctx.get('host'))) {
			// 不回 CORS 头，也不提前响应：让请求继续走，由 CSRF 给出明确原因
			await next();
			return;
		}
		ctx.set('Access-Control-Allow-Origin', origin);
		// 配对 token 走同站 cookie 时，跨端口请求必须是 credentials 模式，
		// 回显来源 + 允许携带凭证才能带上它（通配 `*` 在带凭证时不生效）
		ctx.set('Access-Control-Allow-Credentials', 'true');
		// 同一个 URL 会被不同来源访问，不带 Vary 会把上一个来源的响应头带给下一个
		ctx.vary('Origin');
		if (ctx.method.toUpperCase() !== 'OPTIONS') {
			await next();
			return;
		}
		ctx.set('Access-Control-Allow-Methods', ALLOW_METHODS);
		// 回显浏览器要求的头，`x-csrf-token` 这类自定义头才能过预检
		ctx.set(
			'Access-Control-Allow-Headers',
			ctx.get('access-control-request-headers') || `${CSRF_HEADER}, ${APP_TOKEN_HEADER}`,
		);
		ctx.set('Access-Control-Max-Age', MAX_AGE);
		ctx.status = Status.NoContent;
	};
}
