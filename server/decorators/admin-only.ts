import { createMiddlewareDecorator } from 'koa-use-decorator-router';
import { requireLocalOrAdmin } from '~server/middlewares/local-only';

/**
 * 声明式权限：标了它的路由只有**本机**或**管理权限设备**能调用。
 *
 * 为什么要有它：`localOnly()` 是一张按路径匹配的规则表，负责把 `/data` 下的写操作
 * 整体拦住；但它的两个短板正好落在「新加的读接口」上——
 *
 * - 新接口不写进表里就不受保护，而表在另一个文件里，改接口的人容易漏；
 * - 「这条接口为什么需要管理权限」这个上下文被拆到了远处的正则里。
 *
 * 用法与 `Validate` 一致（`createMiddlewareDecorator` 造装饰器）：
 *
 * ```ts
 * @AdminOnly()
 * @HttpMethod.Get('/images/unused')
 * public async scan(ctx: Koa.Context) { ... }
 * ```
 *
 * 判定与文案复用 `requireLocalOrAdmin`：只读设备会收到「请用管理码重新配对」，
 * 开启反向代理时则提示「写操作需要 admin token」，与规则表那条路径完全一致。
 *
 * **装饰器写在方法上就一定会生效**：路由注册时把它挂进该方法自己的中间件链，
 * 不依赖请求路径长什么样。
 */
export const AdminOnly = createMiddlewareDecorator(requireLocalOrAdmin);
