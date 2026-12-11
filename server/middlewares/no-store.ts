import type { Middleware } from 'koa';

/**
 * JSON 响应一律不缓存。
 *
 * 片库、设置、配对状态都是实时数据，其中**配对码 5 分钟就作废**：任何一层缓存把旧值
 * 返回来，用户看到的就是「刚生成的码，输入却提示不正确或已过期」。浏览器与 WebView
 * 对没有缓存指令的响应可能按启发式规则复用，这里显式关掉，不依赖客户端的默认行为。
 *
 * 只作用于 `application/json`：静态页、图标、HLS 分片与下载流不受影响。
 * 放在 `error()` 之外（更外层），异常响应也一并带上——`error()` 会吞掉异常并写 JSON，
 * 本中间件的 `after next` 仍会执行。
 */
export function noStore(): Middleware {
	return async (ctx, next) => {
		await next();
		// 控制器显式声明过就不覆盖（下载路由已经自己设了 no-store）
		if (!ctx.response.get('Cache-Control') && ctx.response.type.includes('json')) {
			ctx.set('Cache-Control', 'no-store');
		}
	};
}
