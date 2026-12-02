import type { Middleware } from 'koa';
import { Status } from '~shared/http-status';
import { isAllowedHost } from '~server/src/security/local-host';

/**
 * `Host` 头校验：挡住 DNS rebinding。
 *
 * 已有三层防护都建立在「源地址」和「请求来源」上，而 rebinding 恰好能让这两者看起来
 * 都合法：
 *
 * | 层 | 正常判断 | rebinding 时的表现 |
 * | --- | --- | --- |
 * | `appToken()` | 回环免配 | 源地址就是 `127.0.0.1`，放行 |
 * | `localOnly()` | 回环或本机网卡 IP | 同上，放行 |
 * | `csrf()` / `cors()` | `origin.hostname === host.hostname` | 攻击者的页面与请求同域，相等 |
 *
 * 于是攻击者只要把域名短 TTL 解析到 `127.0.0.1`，其页面就能读写本机 API、读走
 * `GET /pair/code` 的配对码。唯一露馅的地方是 `Host` 头：浏览器按 URL 填，攻击者
 * 拿不到控制权，只能是自己的域名。
 *
 * 因此这一层必须放在 `cors()` **之前**：命中非法 Host 时连 CORS 头都不回，
 * 跨站页面连「被拒绝」都读不到。
 *
 * 不放行的情况里没有业务正常路径——PC 用 `localhost`/本机 IP、手机用局域网 IP、
 * 模拟器用 `10.0.2.2`，都在白名单内。将来要支持自建域名 / 反向代理，
 * 扩展方式写在 `security/local-host.ts` 的 `localHostnames()` 上方，这里不需要改。
 */

const REJECT_MESSAGE = '请通过 localhost 或本机 IP 访问本服务';

export function hostGuard(): Middleware {
	return async (ctx, next) => {
		const host = ctx.get('host');
		if (isAllowedHost(host)) {
			return await next();
		}
		// 直接写响应而不是抛错：API 与 web 是两套错误处理（`error()` 只认 ApiError），
		// 这里保持两边行为一致，也不让被拒的请求有机会进到后面的中间件。
		ctx.status = Status.Forbidden;
		ctx.type = 'text/plain';
		ctx.body = REJECT_MESSAGE;
		// 出现这条日志就说明有人在用域名把请求往本机指，值得留痕
		const log = (ctx as Partial<{ log: { warn: (data: object, message: string) => void } }>).log;
		log?.warn?.(
			{ event: 'security.host_rejected', host, source: ctx.request.socket.remoteAddress },
			'Host header rejected',
		);
	};
}
