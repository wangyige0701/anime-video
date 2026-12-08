import { readFile } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import { Status } from '~shared/http-status';
import { RESPONSE_HELPERS, response } from '~server/middlewares/response';

/**
 * 协议层状态码：响应体为空或由中间件直接写，不参与 JSON 信封，也就没有 ctx 辅助方法。
 * 新增状态码时若属于这一类，加到这里并说明原因。
 */
const PROTOCOL_ONLY: Status[] = [
	// CORS 预检：204 带响应体会被 koa 丢掉
	Status.NoContent,
	// 下载路由的方法不允许：跑在 web 服务上，那套没有挂 `response()`
	Status.MethodNotAllowed,
];

/** 只装辅助方法的假上下文：`response()` 只读写 `ctx.status` 与几个方法 */
async function installHelpers() {
	const ctx = { status: 0 };
	await response()(
		ctx as never,
		vi.fn(async () => void 0),
	);
	return ctx as unknown as Record<string, (data?: any, message?: string) => { getBody(): any }> & { status: number };
}

describe('响应辅助方法', () => {
	it('每个方法都按自己的状态码写入 ctx.status，并生成对应信封', async () => {
		const ctx = await installHelpers();
		for (const [name, code] of Object.entries(RESPONSE_HELPERS)) {
			ctx.status = 0;
			const body = ctx[name]!({ id: 1 }, '自定义原因').getBody();
			expect(ctx.status, name).toBe(code);
			expect(body, name).toMatchObject({ code, data: { id: 1 }, message: '自定义原因' });
			expect(body.success, name).toBe(code < Status.Failed);
			expect(typeof body.timestamp, name).toBe('number');
		}
	});

	it('缺省参数给出 null 数据与状态码的标准描述', async () => {
		const ctx = await installHelpers();
		const body = ctx.Conflict!().getBody();
		expect(body).toMatchObject({ data: null, code: Status.Conflict, success: false, message: 'Conflict' });
	});

	it('Ok / BadRequest 是 Success / Failed 的别名', async () => {
		const ctx = await installHelpers();
		expect(ctx.Ok!().getBody()).toMatchObject({ code: Status.Success, success: true });
		// `data` 只传一个参数时 `message` 仍是状态码描述，业务原因要显式给第二参数
		expect(ctx.BadRequest!({ reason: '参数不合法' }, '参数不合法').getBody()).toMatchObject({
			code: Status.Failed,
			success: false,
			data: { reason: '参数不合法' },
			message: '参数不合法',
		});
	});

	it('套一层的响应只保留内层 data，不叠加信封', async () => {
		const ctx = await installHelpers();
		const inner = ctx.Success!({ list: [1, 2] });
		const outer = ctx.Success!(inner as never).getBody();
		expect(outer.data).toEqual({ list: [1, 2] });
		expect(outer.code).toBe(Status.Success);
	});

	it('Status 里的每个状态码都有归属：辅助方法或协议层豁免', async () => {
		const wrapped = new Set<number>(Object.values(RESPONSE_HELPERS));
		const missing = Object.values(Status)
			.filter((value): value is Status => typeof value === 'number')
			.filter((code) => !wrapped.has(code) && !PROTOCOL_ONLY.includes(code));
		expect(missing).toEqual([]);
	});

	it('koa-response.d.ts 与实际注入的方法一一对应', async () => {
		const source = await readFile(new URL('../../server/koa-response.d.ts', import.meta.url), 'utf8');
		const declared = [...source.matchAll(/^\s+(\w+): KoaResponse;$/gm)].map(([, name]) => name!).sort();
		expect(declared).toEqual([...Object.keys(RESPONSE_HELPERS), 'Ok', 'BadRequest'].sort());
	});
});
