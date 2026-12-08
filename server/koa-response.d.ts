/// <reference types="koa" />

import type { Response } from '~types/response';

export {};

type KoaResponse = <T extends any>(data?: T, message?: string) => Response<T>;

declare module 'koa' {
	interface DefaultContext {
		Success: KoaResponse;
		Ok: KoaResponse;
		Failed: KoaResponse;
		BadRequest: KoaResponse;
		Unauthorized: KoaResponse;
		Forbidden: KoaResponse;
		NotFound: KoaResponse;
		Conflict: KoaResponse;
		Gone: KoaResponse;
		TooManyRequests: KoaResponse;
		InternalServerError: KoaResponse;
		BadGateway: KoaResponse;
		ServiceUnavailable: KoaResponse;
		GatewayTimeout: KoaResponse;
		InsufficientStorage: KoaResponse;
	}
}
