/**
 * 下载器适配器的公共契约。
 *
 * 服务端只做三件事：把磁力交给外部下载器、问它进度、在完成后落位。**不实现 BT 协议**，
 * 也不 `spawn` 任何下载器进程——真正的下载由用户自己装的 qBittorrent / aria2 完成，
 * 这里只是一个很薄的客户端。
 *
 * 适配器只回答「这个任务现在什么状态」，不判断「能不能落位」：落位是
 * `downloads/place.ts` 的事，它还要看目标季、磁盘、同名冲突。
 */
import type { DownloadEngineKind } from '~shared/download-defaults';

/** 对外只暴露三种状态：中间态（校验、排队、做种）一律算 `downloading` */
export type DownloadEngineState = 'downloading' | 'completed' | 'error';

export interface DownloadEngineAddInput {
	magnet: string;
	/**
	 * 下载器写盘目录（绝对路径）。
	 *
	 * 由服务端按目标季目录决定，**不接受客户端传值**：把写盘位置开放成可配置项
	 * 等于给接口一个任意写文件的入口。跨机下载器（NAS 上的 qB）与同机的路径不同，
	 * 这一批只支持「下载器与服务端在同一台机器」，路径前缀映射等真有需求再加。
	 */
	savePath: string;
	/** 仅用于下载器里的显示名，**不参与命名**（文件名始终以落位时的实际文件为准） */
	name?: string;
}

export interface DownloadEngineTaskStatus {
	state: DownloadEngineState;
	/** 0–1 */
	progress: number;
	/** 下载器报告的写盘目录；用于落位时找文件 */
	savePath?: string;
	/** `state=error` 时的可读原因 */
	message?: string;
}

export interface DownloadEngine {
	readonly kind: DownloadEngineKind;
	add(input: DownloadEngineAddInput): Promise<{ taskId: string }>;
	status(taskId: string): Promise<DownloadEngineTaskStatus>;
	remove(taskId: string): Promise<void>;
	/** 连通性探测；成功返回一句可读描述，失败抛 `ApiError` */
	probe(): Promise<string>;
}
