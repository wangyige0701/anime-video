import { AxiosRequest } from 'axios-useful';
import { ServerRoot } from '~shared/server-route-config';
import { EVENT_NAMES } from '~shared/events';
import type { DownloadEngineKind } from '~shared/download-defaults';
import { API } from '@/api';
import { subscribe } from '@/event/bus';

/**
 * 下载任务接口。
 *
 * 服务端**没有后台轮询**：进度只在调 `refreshDownloads()` 时问一次下载器。
 * 所以这里的 `subscribeDownloadProgress` 只推送「状态真的变了」的帧，
 * 前端不要把它当成实时进度条——用户不点刷新，数字就不会动。
 *
 * 契约见 `docs/modules/server/downloads.md`。
 */
export type DownloadTaskState = 'created' | 'downloading' | 'completed' | 'placed' | 'done' | 'error';

export interface DownloadTaskView {
	taskId: string;
	kind: 'ingest' | 'replace';
	engineKind: DownloadEngineKind;
	seriesId: string;
	seasonId: string;
	episodeId?: string;
	/** 绑定中的空集占位（没有绑定时缺省） */
	slotId?: string;
	title: string;
	state: DownloadTaskState;
	/** 0–1 */
	progress: number;
	message?: string;
	retryCount: number;
	placedEpisodeId?: string;
	/** 换源落位后的 id 增量：前端立即应用，别等下次刷新 */
	idMapPatch?: { generatedAt: string; episodes: Record<string, string> };
	createdAt: number;
	updatedAt: number;
}

export interface DownloadListResult {
	tasks: DownloadTaskView[];
	/** 前端据此决定「交给下载器」是否渲染，省掉一次设置请求 */
	engine: { kind: DownloadEngineKind; configured: boolean };
}

export interface DownloadRefreshResult {
	sampled: number;
	failures: Array<{ taskId: string; message: string }>;
	/** 这一轮刚下完（已入库或待重试入库）的 taskId */
	completed: string[];
}

export interface DownloadCreateInput {
	kind: 'ingest' | 'replace';
	seasonId: string;
	/** `kind=replace` 必填 */
	episodeId?: string;
	magnet: string;
	title?: string;
}

/**
 * SSE 帧：普通快照 + 取消时的 `removed`。
 *
 * `state` 必须从 `Partial<DownloadTaskView>` 里摘出去再交叉：直接交叉会得到
 * `(DownloadTaskState | undefined) & (DownloadTaskState | 'removed')`，`removed` 被吃掉。
 */
export type DownloadProgressEvent = Omit<Partial<DownloadTaskView>, 'state'> & {
	taskId: string;
	state: DownloadTaskState | 'removed';
};

const DOWNLOAD_URL = `${ServerRoot.DATA}/downloads`;

export function getDownloads() {
	return API.get<any, DownloadListResult>(DOWNLOAD_URL, { silentError: true });
}

/** 手动刷新进度：把还在跑的任务问一次下载器，下完的顺手入库 */
export function refreshDownloads() {
	return API.post<any, DownloadRefreshResult>(`${DOWNLOAD_URL}/refresh`, null, {
		silentError: true,
		single: { type: AxiosRequest.Single.NEXT },
	});
}

export function createDownload(input: DownloadCreateInput) {
	return API.post<any, DownloadTaskView>(DOWNLOAD_URL, input, { silentError: true });
}

/** 重试入库（下载已完成但落位失败时） */
export function placeDownload(taskId: string) {
	return API.post<any, DownloadTaskView>(`${DOWNLOAD_URL}/${encodeURIComponent(taskId)}/place`, null, {
		silentError: true,
	});
}

/** 下载器拿不到进度时由用户确认「已经下完了」，服务端随后尝试入库 */
export function completeDownload(taskId: string) {
	return API.post<any, DownloadTaskView>(`${DOWNLOAD_URL}/${encodeURIComponent(taskId)}/complete`, null, {
		silentError: true,
	});
}

export function cancelDownload(taskId: string) {
	return API.delete<any, { deleted: boolean; engineError?: string }>(
		`${DOWNLOAD_URL}/${encodeURIComponent(taskId)}`,
		{
			silentError: true,
		},
	);
}

/** 订阅任务快照；退订函数交给组件在卸载时调用 */
export function subscribeDownloadProgress(callback: (event: DownloadProgressEvent) => void) {
	return subscribe<DownloadProgressEvent>(EVENT_NAMES.downloadProgress, callback);
}
