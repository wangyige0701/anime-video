import type Koa from 'koa';
import type { Middleware } from 'koa';
import type { Response as ResponseImpl } from '~types/response';
import { Status } from '~shared/http-status';
import Statuses from 'statuses';

export class Response<T extends any> implements ResponseImpl<T> {
	public timestamp!: number;

	constructor(
		public data: any,
		public code: number,
		public success: boolean,
		public message: string,
	) {
		if (data instanceof Response) {
			return new Response(data.data, code, success, message);
		}
		this.timestamp = Date.now();
	}

	public getBody() {
		return {
			code: this.code,
			data: this.data,
			success: this.success,
			message: this.message,
			timestamp: this.timestamp,
		};
	}
}

/** `ctx.Success()` 一类辅助方法的形状：`data` 缺省为 null，`message` 缺省取状态码的标准描述 */
type ResponseHelper = (data?: any, message?: string) => ResponseImpl<any>;

/**
 * 挂到 koa 上下文上的响应辅助方法：方法名 → 状态码。
 *
 * 只收「带 JSON 响应体」的状态码。204（预检结束）与 405（下载路由方法不允许）属于协议层
 * 空响应，由中间件直接写 `ctx.status`，套上信封反而会被 koa 丢掉响应体。
 *
 * 新增 `Status` 成员时这张表和 `server/koa-response.d.ts` 必须一起加：
 * `test/server/response-helper.test.ts` 会比对两张清单，漏一处就失败。
 */
export const RESPONSE_HELPERS = {
	Success: Status.Success,
	Failed: Status.Failed,
	Unauthorized: Status.Unauthorized,
	Forbidden: Status.Forbidden,
	NotFound: Status.NotFound,
	Conflict: Status.Conflict,
	Gone: Status.Gone,
	TooManyRequests: Status.TooManyRequests,
	InternalServerError: Status.InternalServerError,
	BadGateway: Status.BadGateway,
	ServiceUnavailable: Status.ServiceUnavailable,
	GatewayTimeout: Status.GatewayTimeout,
	InsufficientStorage: Status.InsufficientStorage,
} as const satisfies Record<string, Status>;

function createResponseHelper(ctx: Koa.Context, code: Status): ResponseHelper {
	// 状态码就是成功/失败的唯一判据，避免调用方另外传一个可能和状态码矛盾的布尔值
	const success = code < Status.Failed;
	// `statuses` 收录了本枚举里的全部状态码；万一将来加了它不认识的，也用「HTTP 码」兜底
	const fallback = Statuses.message[code] ?? `HTTP ${code}`;
	return (data: any = null, message = fallback) => {
		ctx.status = code;
		return new Response(data, code, success, message);
	};
}

export function response(): Middleware {
	return async (ctx, next) => {
		const helpers = ctx as unknown as Record<string, ResponseHelper>;
		for (const [name, code] of Object.entries(RESPONSE_HELPERS)) {
			helpers[name] = createResponseHelper(ctx, code);
		}
		// 语义等价的两个名字都保留：`Ok` / `BadRequest` 是 HTTP 语境的读法
		helpers.Ok = helpers.Success!;
		helpers.BadRequest = helpers.Failed!;

		await next();
	};
}
