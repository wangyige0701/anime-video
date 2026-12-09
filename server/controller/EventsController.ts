import type Koa from 'koa';
import { isUndefined, createPromise } from '@wang-yige/utils';
import { Context, Controller, HttpMethod, ResponseHeader, Singleton } from 'koa-use-decorator-router';
import { Status } from '~shared/http-status';
import { ServerRoot } from '~shared/server-route-config';
import { EVENT_TYPES } from '~shared/events';
import { eventBus } from '~server/src/event/bus';

/** 心跳间隔：写一个 SSE 注释帧，既保活也让对端能发现连接已死 */
const HEARTBEAT_MS = 25000;

/**
 * 统一的单向通知通道。
 *
 * 一条连接承载 `EVENT_TYPES` 里的全部事件，前端按事件名分发；需要新类型时往
 * `shared/events.ts` 的表里加一项即可，不需要再开一条 SSE。
 *
 * 连接建立后先补发「每种类型最近一次」的数据：订阅者常常在状态已经变化之后才连上来
 * （比如刚打开面板），不补发就要等下一轮采样。
 *
 * 写作格式遵循 SSE：`event: <name>\ndata: <json>\n\n`，心跳用注释行 `: ping`。
 */
@Singleton()
@Controller(ServerRoot.DATA)
export class EventsController {
	@HttpMethod.Get('/events')
	@ResponseHeader('Content-Type', 'text/event-stream')
	@ResponseHeader('Cache-Control', 'no-cache, no-transform')
	@ResponseHeader('Connection', 'keep-alive')
	@ResponseHeader('X-Accel-Buffering', 'no')
	public async streamEvents(@Context() ctx: Koa.Context) {
		// SSE 直接写原始响应流，不交给 Koa 的响应体处理；状态码仍取 `Status`，不写字面量
		ctx.status = Status.Success;
		ctx.respond = false;
		ctx.req.setTimeout(0);
		ctx.res.flushHeaders();

		let closed = false;
		const unsubscribes: Array<() => void> = [];
		const { resolve: resolveStream, promise } = createPromise<void>();

		const write = (chunk: string) => {
			if (closed || ctx.res.writableEnded || ctx.res.destroyed) {
				close('write_failed');
				return;
			}
			ctx.res.write(chunk);
		};

		const close = (reason: 'client_closed' | 'write_failed') => {
			if (closed) {
				return;
			}
			closed = true;
			clearInterval(heartbeat);
			for (const unsubscribe of unsubscribes) {
				unsubscribe();
			}
			resolveStream();
			ctx.log.debug({ event: 'events.stream.closed', reason }, 'Event stream closed');
		};

		const heartbeat = setInterval(() => {
			write(': ping\n\n');
		}, HEARTBEAT_MS);

		ctx.res.once('close', () => close('client_closed'));
		ctx.res.once('error', (error) => {
			ctx.log.warn({ event: 'events.stream.error', err: error }, 'Event stream response error');
			close('write_failed');
		});

		for (const type of EVENT_TYPES) {
			unsubscribes.push(
				eventBus.on(type, (data) => {
					write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
				}),
			);
			// 补发当前状态；进度类型在结束时会发 null，这里同样补发，前端据此收起进度
			const latest = eventBus.latestOf(type);
			if (!isUndefined(latest)) {
				write(`event: ${type}\ndata: ${JSON.stringify(latest)}\n\n`);
			}
		}

		ctx.log.debug({ event: 'events.stream.connected', types: EVENT_TYPES.length }, 'Event stream connected');

		await promise;
	}
}
