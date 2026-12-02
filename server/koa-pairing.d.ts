import 'koa';
import type { PairingScope } from '~shared/pairing';

declare module 'koa' {
	interface DefaultState {
		/**
		 * 本次请求携带的配对 token 权限。
		 *
		 * 由 `appToken()` 校验通过后写入，供后续中间件（`localOnly()`）判断这台设备
		 * 是只读还是可管理，避免重复查一次 token。
		 */
		pairingScope?: PairingScope;
	}
}
