import type { Response } from '~types/response';
import { EVENT_NAMES } from '~shared/events';
import { subscribe } from '@/event/bus';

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

export type SystemInfoCallback = (systemInfo: SystemInfo) => void;

/** 服务端在统一事件连接上推送的载荷：采集成功与失败用同一个事件名区分 */
type SystemInfoEvent = { type: 'system'; data: Response<SystemInfo> } | { type: 'error'; data: { message: string } };

/**
 * 订阅系统信息。
 *
 * 走全局事件连接（`/data/events`），不再单独开 `/system/stream`：
 * 一条连接承载多种通知，订阅与退订由 `@/event/bus` 统一管理。
 * 采集失败只跳过这一帧——面板显示上一轮数据比清空更好。
 */
export function subscribeSystemInfo(callback: SystemInfoCallback) {
	return subscribe<SystemInfoEvent>(EVENT_NAMES.systemInfo, (event) => {
		if (event.type !== 'system' || !event.data.success) {
			return;
		}
		callback(event.data.data);
	});
}
