/**
 * 系统信息采样与广播。
 *
 * 系统信息是「服务端主动告诉前端」的状态，和文件里的业务数据不是一类东西，所以采样、
 * 循环与广播都收在这个模块，控制器不再承担生产者职责（`controller/` 只放路由）。
 *
 * 三个关键约束：
 *
 * - **有人看才采集**：启停跟着事件总线上 `system` 类型的订阅数走（`bindSystemInfoBroadcast()`
 *   用 `onCount()` 挂上去），没有一个前端在听就彻底停下，不在后台空转；
 * - **不并发采集**：上一轮还没结束就不会开下一轮（`collecting`），慢机器上不会堆积；
 * - **载荷套统一外壳**：推送的是 `Response<SystemInfo>` 的 body，与其它接口同形，前端
 *   `subscribeSystemInfo()` 直接按 `success/data` 解析，不需要额外的兼容分支。
 */
import { OSUtils, type MemoryInfo, type MonitorResult } from 'node-os-utils';
import { EVENT_NAMES } from '~shared/events';
import { Status } from '~shared/http-status';
import { eventBus } from '~server/src/event/bus';
import { Response } from '~server/middlewares/response';

/** 采样周期：前端状态栏按这个节奏刷新 */
export const SYSTEM_INFO_INTERVAL_MS = 2000;

/** 内存变化相对缓慢，底层读取可以更稀疏；广播仍按采样周期发最新缓存值 */
const MEMORY_CACHE_TTL_MS = 5000;

// 复用监控库实例，并让监控项缓存与全局采集周期保持一致。
const osUtils = new OSUtils({
	cacheTTL: SYSTEM_INFO_INTERVAL_MS,
	cpu: { cacheTTL: SYSTEM_INFO_INTERVAL_MS },
	memory: { cacheTTL: MEMORY_CACHE_TTL_MS },
});

export interface SystemInfo {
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
}

/** 推送载荷：采集成功与失败用同一个事件名，靠 `type` 区分 */
export type SystemInfoEvent =
	| { type: 'system'; data: ReturnType<Response<SystemInfo>['getBody']> }
	| { type: 'error'; data: { message: string } };

/** 采集一次系统信息；失败抛错，由广播层转成 `error` 事件，不打断采集循环 */
export async function collectSystemInfo(): Promise<SystemInfo> {
	// CPU 与内存信息彼此独立，可并行采集以缩短耗时。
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

/**
 * 采集循环。
 *
 * 只管「按周期采集并广播」，谁来决定启停交给绑定层；`collect` 可注入，测试不必真的读
 * 系统指标。`start()` 会立刻采一次：新订阅者已经在等了，等一个周期才出第一个数会显得卡。
 */
export class SystemInfoBroadcaster {
	private running = false;
	private timer: ReturnType<typeof setTimeout> | undefined;
	private collecting = false;

	constructor(private readonly collect: () => Promise<SystemInfo> = collectSystemInfo) {}

	start() {
		// 重复 start（多个订阅者陆续进来）不该开出第二条循环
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
			const data = new Response(await this.collect(), Status.Success, true, 'OK').getBody();
			eventBus.emit(EVENT_NAMES.systemInfo, { type: 'system', data } satisfies SystemInfoEvent);
		} catch (error) {
			const message = error instanceof Error ? error.message : 'Unable to collect system information';
			eventBus.emit(EVENT_NAMES.systemInfo, { type: 'error', data: { message } } satisfies SystemInfoEvent);
		} finally {
			this.collecting = false;
			// 失败也继续排下一轮：偶发一次读不到指标，不该让状态栏永久停更
			if (this.running) {
				this.timer = setTimeout(() => {
					this.timer = undefined;
					void this.collectAndBroadcast();
				}, SYSTEM_INFO_INTERVAL_MS);
			}
		}
	}
}

/**
 * 把采集器接到事件总线的订阅数上：有人订阅就启动，最后一个离开就停。
 *
 * 在生产入口调用一次即可（`server/cli/server.ts`），不要放进控制器模块——那会把
 * 「模块被 import」当成「服务已启动」来用。返回取消绑定的函数，仅供测试与关停使用。
 */
export function bindSystemInfoBroadcast(broadcaster: SystemInfoBroadcaster = new SystemInfoBroadcaster()) {
	return eventBus.onCount(EVENT_NAMES.systemInfo, (count) => {
		if (count > 0) {
			broadcaster.start();
		} else {
			broadcaster.stop();
		}
	});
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
		// 监控库把失败当成结果返回；这里统一转成异常，交由广播层写成 error 事件
		throw new Error(result.error.message);
	}
	return result.data;
}
