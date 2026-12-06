import type Koa from 'koa';
import { Context, Controller, HttpMethod, Singleton } from 'koa-use-decorator-router';
import { OSUtils, type MemoryInfo, type MonitorResult } from 'node-os-utils';
import { ServerRoot } from '~shared/server-route-config';
import { EVENT_NAMES } from '~shared/events';
import { Response } from '~server/middlewares/response';
import { eventBus } from '~server/src/event/bus';

const UPDATE_INTERVAL_MS = 2000;
const MEMORY_CACHE_TTL_MS = 5000;
// 复用监控库实例，并让监控项缓存与全局采集周期保持一致。
const osUtils = new OSUtils({
	cacheTTL: UPDATE_INTERVAL_MS,
	cpu: { cacheTTL: UPDATE_INTERVAL_MS },
	// 内存变化相对缓慢，降低底层系统读取频率，但仍按采集周期广播最新缓存。
	memory: { cacheTTL: MEMORY_CACHE_TTL_MS },
});

@Singleton()
@Controller(ServerRoot.DATA)
export class SystemController {
	@HttpMethod.Get('/system')
	public async getSystemInfo(@Context() ctx: Koa.Context) {
		return ctx.Success(await collectSystemInfo());
	}
}

type SystemInfo = {
	cpu: {
		usagePercentage: number;
	};
	memory: {
		total: number;
		used: number;
		free: number;
		available: number;
		usagePercentage: number;
	};
};

// SSE 推送事件，成功和失败使用不同的事件类型。
type SystemInfoEvent =
	| { type: 'system'; data: ReturnType<Response<SystemInfo>['getBody']> }
	| { type: 'error'; data: { message: string } };

/**
 * 系统信息采集器。
 *
 * 不再是 SSE 端点：采集结果写到全局事件总线（`EVENT_NAMES.systemInfo`），由
 * `/data/events` 那条统一连接推给所有前端。启停跟着总线上该类型的订阅数走——
 * 没有客户端在看就不采集，避免后台空转。
 */
class SystemInfoCollector {
	// 是否已在采集循环中；重复 start 不会开两条循环
	private running = false;
	// 采集完成后等待下一轮的定时器
	private timer: NodeJS.Timeout | undefined;
	// 防止采集任务尚未完成时重复启动
	private collecting = false;

	start() {
		if (this.running) {
			return;
		}
		this.running = true;
		void this.collectAndBroadcast();
	}

	stop() {
		this.running = false;
		if (this.timer) {
			clearTimeout(this.timer);
			this.timer = undefined;
		}
	}

	private async collectAndBroadcast() {
		if (this.collecting || !this.running) {
			return;
		}
		this.collecting = true;
		try {
			const data = new Response(await collectSystemInfo(), 200, true, 'OK').getBody();
			eventBus.emit(EVENT_NAMES.systemInfo, { type: 'system', data } satisfies SystemInfoEvent);
		} catch (error) {
			const message = error instanceof Error ? error.message : 'Unable to collect system information';
			eventBus.emit(EVENT_NAMES.systemInfo, { type: 'error', data: { message } } satisfies SystemInfoEvent);
		} finally {
			this.collecting = false;
			if (this.running) {
				this.timer = setTimeout(() => {
					this.timer = undefined;
					void this.collectAndBroadcast();
				}, UPDATE_INTERVAL_MS);
			}
		}
	}
}

// 控制器实例之外只创建一个采集器，避免每个请求重复采集系统信息。
const systemInfoCollector = new SystemInfoCollector();

// 事件连接订阅 `system` 时启动采集；最后一个订阅者离开就停。注册时会先回调一次当前数量。
eventBus.onCount(EVENT_NAMES.systemInfo, (count) => {
	if (count > 0) {
		systemInfoCollector.start();
	} else {
		systemInfoCollector.stop();
	}
});

async function collectSystemInfo(): Promise<SystemInfo> {
	// CPU 与内存信息彼此独立，可并行采集以缩短接口响应时间。
	const [cpu, memory] = await Promise.all([osUtils.cpu.usage(), osUtils.memory.info()]);
	const cpuUsage = getMonitorData(cpu);
	const memoryInfo = getMonitorData(memory);

	return {
		cpu: {
			usagePercentage: cpuUsage,
		},
		memory: getMemoryData(memoryInfo),
	};
}

function getMemoryData(memory: MemoryInfo) {
	return {
		// 容量统一使用字节，避免传输层混用 MB、GB 等单位。
		total: memory.total.toBytes(),
		used: memory.used.toBytes(),
		free: memory.free.toBytes(),
		available: memory.available.toBytes(),
		usagePercentage: memory.usagePercentage,
	};
}

function getMonitorData<T>(result: MonitorResult<T>) {
	if (!result.success) {
		// 统一将监控库的失败结果转为接口异常处理流程。
		throw new Error(result.error.message);
	}
	return result.data;
}
