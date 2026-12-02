import type Koa from 'koa';
import { Context, Controller, HttpMethod, Singleton } from 'koa-use-decorator-router';
import { Status } from '~shared/http-status';
import { APP_TOKEN_COOKIE, APP_TOKEN_HEADER, type PairingScope } from '~shared/pairing';
import { ServerRoot } from '~shared/server-route-config';
import { Validate } from '~server/decorators/validate';
import { readClientToken } from '~server/middlewares/app-token';
import { isLocalRequest } from '~server/src/security/local-host';
import { ApiError } from '~server/src/error';
import { isAttemptBlocked, recordAttemptFailure, recordAttemptSuccess } from '~server/src/pairing/attempts';
import {
	consumePairingCode,
	getPairingCode,
	getPairingSummary,
	issueToken,
	revokeTokens,
	rotatePairingCode,
	verifyTokenScope,
} from '~server/src/pairing/store';
import { pairingRequestSchema } from '~server/src/schema/pairing';

/** cookie 有效期取 10 年：配对属于「这台设备长期可用」，不该过一段时间就失效 */
const TOKEN_MAX_AGE_MS = 10 * 365 * 24 * 60 * 60 * 1000;

/**
 * 从查询串里取要签发哪种码。
 *
 * 只有本机能调用，所以「用 `?scope=admin` 把自己升级」这条路走不通——非本机在
 * `getCode` / `rotateCode` 里已经被 `isLocalRequest()` 拦掉了。管理码的常规用法是
 * 在无头设备上 `pnpm server cli pair code --admin`。
 */
function scopeFromQuery(ctx: Koa.Context): PairingScope {
	return ctx.query.scope === 'admin' ? 'admin' : 'read';
}

/**
 * 设备配对。
 *
 * 流程只有两步：电脑上看配对码 → 客户端提交配对码换 token。配对码一次性、5 分钟过期、
 * 失败次数按来源地址限流；token 只存哈希，浏览器侧用同站 HttpOnly cookie 承载，
 * 原生客户端用 `x-app-token` 头。
 *
 * 这里所有路径都在 `shared/pairing` 的 `PAIRING_ROOT` 下，因此不经过 token 与 CSRF
 * 校验——还没配对时没有任何凭据可用，安全性由配对码本身与限流保证。
 */
@Singleton()
@Controller(ServerRoot.PAIR)
export class PairingController {
	@HttpMethod.Post('/')
	@Validate(() => pairingRequestSchema)
	public async pair(@Context() ctx: Koa.Context) {
		// 关闭配对等同于不允许局域网设备接入，此时不该再签发新 token
		if (!__APP_CONFIG__.pairing.enabled) {
			throw new ApiError(Status.Forbidden, '服务未开放局域网访问', '服务未开放局域网访问');
		}
		const source = ctx.request.socket.remoteAddress ?? 'unknown';
		if (isAttemptBlocked(source)) {
			throw new ApiError(Status.Forbidden, '配对尝试过于频繁，请稍后再试', '配对尝试过于频繁，请稍后再试');
		}

		const { code } = ctx.request.body as { code: string };
		// 权限由配对码决定：客户端提交的只是那 6 位数字，不能自己声明想要什么权限
		const scope = await consumePairingCode(code);
		if (!scope) {
			recordAttemptFailure(source);
			ctx.log.warn({ event: 'pairing.failed', source }, 'Pairing failed');
			throw new ApiError(
				Status.Unauthorized,
				'配对码不正确或已过期，请在服务所在电脑上重新查看',
				'配对码不正确或已过期，请在服务所在电脑上重新查看',
			);
		}

		recordAttemptSuccess(source);
		const { token } = await issueToken(scope);
		ctx.cookies.set(APP_TOKEN_COOKIE, token, {
			httpOnly: true,
			sameSite: 'strict',
			secure: __APP_CONFIG__.server.protocol === 'https',
			path: '/',
			maxAge: TOKEN_MAX_AGE_MS,
			overwrite: true,
		});
		ctx.log.info({ event: 'pairing.paired', source, scope }, 'Device paired');
		// 浏览器用 cookie，原生客户端取这里的 token 放进请求头
		return ctx.Success({ token, header: APP_TOKEN_HEADER, scope });
	}

	/** 配对码只能在本机查看：它就是「人在机器前」的证明 */
	@HttpMethod.Get('/code')
	public async getCode(@Context() ctx: Koa.Context) {
		if (!isLocalRequest(ctx)) {
			throw new ApiError(Status.Forbidden, '配对码只能在运行服务的电脑上查看');
		}
		const ttlSeconds = __APP_CONFIG__.pairing.codeTtlSeconds;
		const scope = scopeFromQuery(ctx);
		const { value, expiresAt } = await getPairingCode(ttlSeconds * 1000, scope);
		return ctx.Success({ code: value, expiresAt, ttlSeconds, scope });
	}

	/**
	 * 强制换一个新码，旧的立即作废。
	 *
	 * 与 GET 分开：GET 的语义是「看看现在的码」，有效期内必须返回同一个值，
	 * 否则每次刷新页面都会把用户刚发给手机的码换掉。面板上的「重新生成」要的是真的换。
	 */
	@HttpMethod.Post('/code')
	public async rotateCode(@Context() ctx: Koa.Context) {
		if (!isLocalRequest(ctx)) {
			throw new ApiError(Status.Forbidden, '配对码只能在运行服务的电脑上查看');
		}
		const ttlSeconds = __APP_CONFIG__.pairing.codeTtlSeconds;
		const scope = scopeFromQuery(ctx);
		const { value, expiresAt } = await rotatePairingCode(ttlSeconds * 1000, scope);
		ctx.log.info({ event: 'pairing.code_rotated', scope }, 'Pairing code rotated');
		return ctx.Success({ code: value, expiresAt, ttlSeconds, scope });
	}

	@HttpMethod.Get('/status')
	public async getStatus(@Context() ctx: Koa.Context) {
		const required = __APP_CONFIG__.pairing.enabled;
		const local = isLocalRequest(ctx);
		// 本机天然是管理员；局域网设备看自己的 token 权限，没用 token 就是 null
		const scope: PairingScope | null = local ? 'admin' : await verifyTokenScope(readClientToken(ctx));
		const summary = await getPairingSummary();
		// 本机额外给出 token 数量，方便排查「到底配对过几台设备」
		return ctx.Success({
			required,
			paired: !required || Boolean(scope),
			scope,
			tokenCount: local ? summary.tokenCount : null,
			adminTokenCount: local ? summary.adminTokenCount : null,
			codeExpiresAt: local ? summary.codeExpiresAt : null,
		});
	}

	/** 清除全部配对（换手机、怀疑被陌生设备配过时使用） */
	@HttpMethod.Post('/reset')
	public async reset(@Context() ctx: Koa.Context) {
		if (!isLocalRequest(ctx)) {
			throw new ApiError(Status.Forbidden, '只能在运行服务的电脑上清除配对');
		}
		const revoked = await revokeTokens();
		ctx.log.info({ event: 'pairing.revoked', revoked }, 'Pairing tokens revoked');
		return ctx.Success({ revoked });
	}
}
