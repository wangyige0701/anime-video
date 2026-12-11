import type Koa from 'koa';
import { describe, expect, it, vi } from 'vitest';
import { noStore } from '~server/middlewares/no-store';

/** 最小可用的 Koa 上下文替身：只需要 `response.get` / `response.type` / `set` */
function createContext(type: string, existing: string = '') {
	const set = vi.fn();
	const ctx = {
		response: {
			get: (name: string) => (name === 'Cache-Control' ? existing : ''),
			type,
		},
		set,
	} as unknown as Koa.Context;
	return { ctx, set };
}

async function run(type: string, existing?: string) {
	const { ctx, set } = createContext(type, existing);
	await noStore()(ctx, async () => void 0);
	return set;
}

describe('JSON 响应不缓存', () => {
	it('JSON 响应补 Cache-Control: no-store', async () => {
		const set = await run('application/json; charset=utf-8');
		expect(set).toHaveBeenCalledWith('Cache-Control', 'no-store');
	});

	it('非 JSON 响应不动（静态页、下载流）', async () => {
		expect(await run('text/html; charset=utf-8')).not.toHaveBeenCalled();
		expect(await run('image/png')).not.toHaveBeenCalled();
	});

	it('控制器已经声明过就不覆盖', async () => {
		expect(await run('application/json', 'public, max-age=60')).not.toHaveBeenCalled();
	});
});
