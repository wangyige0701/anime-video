/**
 * aria2 JSON-RPC 适配器。
 *
 * 与 qBittorrent 的区别都在细节里：
 *
 * - aria2 **没有用户名**，只有 `--rpc-secret`。设置里两栏照旧（qB 需要用户名），
 *   这里把 `password` 当 secret 用，`username` 忽略——页面上会说明这一栏的含义；
 * - 所有调用都是同一个 `POST /jsonrpc`，方法名与参数在请求体里；
 * - 任务标识是 aria2 自己发的 `gid`，不是 infohash（`tellStatus` 只认 gid）。
 */
import { Status } from '~shared/http-status';
import { ApiError } from '~server/src/error';
import { requestJson } from '~server/src/integrations/http';
import type { DownloadEngine, DownloadEngineAddInput, DownloadEngineTaskStatus } from './types';

const REQUEST_TIMEOUT_MS = 15000;

export interface Aria2Options {
	url: string;
	/** `--rpc-secret` 的值；空串表示没开鉴权 */
	secret: string;
}

interface RpcResponse<T> {
	result?: T;
	error?: { code: number; message: string };
}

export function createAria2Engine(options: Aria2Options): DownloadEngine {
	const endpoint = `${options.url.replace(/\/+$/, '')}/jsonrpc`;
	const token = options.secret ? `token:${options.secret}` : '';

	async function rpc<T>(method: string, params: unknown[]): Promise<T> {
		const body = JSON.stringify({
			jsonrpc: '2.0',
			id: 'anime-video',
			method,
			// 开鉴权时 `token:…` 必须是第一个参数，这是 aria2 的约定
			params: token ? [token, ...params] : params,
		});
		let response: Awaited<ReturnType<typeof requestJson<RpcResponse<T>>>>;
		try {
			response = await requestJson<RpcResponse<T>>(endpoint, {
				method: 'POST',
				rawBody: body,
				headers: { 'Content-Type': 'application/json' },
				timeout: REQUEST_TIMEOUT_MS,
				proxy: '',
			});
		} catch (error) {
			throw engineError(`无法连接下载器：${error instanceof Error ? error.message : String(error)}`);
		}
		if (response.data?.error) {
			throw engineError(`下载器返回错误：${describeRpcError(response.data.error)}`);
		}
		if (response.status !== 200 || !response.data) {
			throw engineError(`下载器返回异常状态（HTTP ${response.status}）`);
		}
		return response.data.result as T;
	}

	return {
		kind: 'aria2',

		async add(input: DownloadEngineAddInput) {
			const gid = await rpc<string>('aria2.addUri', [
				[input.magnet],
				// 只定目录：文件名交给 BT 元数据，落位时仍以实际文件为准
				{ dir: input.savePath },
			]);
			if (!gid) {
				throw engineError('下载器没有返回任务 id');
			}
			return { taskId: gid };
		},

		async status(taskId: string): Promise<DownloadEngineTaskStatus> {
			const detail = await rpc<Aria2Status>('aria2.tellStatus', [
				taskId,
				['status', 'completedLength', 'totalLength', 'dir', 'errorMessage'],
			]);
			const total = Number(detail.totalLength) || 0;
			const completed = Number(detail.completedLength) || 0;
			const progress = total > 0 ? Math.min(1, completed / total) : 0;
			const savePath = detail.dir || undefined;

			if (detail.status === 'complete') {
				return { state: 'completed', progress: 1, ...(savePath ? { savePath } : {}) };
			}
			if (detail.status === 'error' || detail.status === 'removed') {
				return {
					state: 'error',
					progress,
					...(savePath ? { savePath } : {}),
					message:
						detail.status === 'removed'
							? '任务已从下载器中移除（可能被手动删除）'
							: detail.errorMessage || '下载器报告异常',
				};
			}
			return { state: 'downloading', progress, ...(savePath ? { savePath } : {}) };
		},

		async remove(taskId: string) {
			// forceRemove 对已停止的任务也返回成功；任务不在（gid 未知）时如实抛出
			await rpc('aria2.forceRemove', [taskId]);
		},

		async probe() {
			const version = await rpc<{ version: string }>('aria2.getVersion', []);
			return `aria2 ${version?.version ?? '(未知版本)'} 可用`;
		},
	};
}

interface Aria2Status {
	status: string;
	completedLength: string;
	totalLength: string;
	dir?: string;
	errorMessage?: string;
}

function describeRpcError(error: { code: number; message: string }) {
	// 1 = 通用错误，24 = 鉴权失败（aria2 用 24 表示 token 不对）
	if (error.code === 24) {
		return 'RPC 密钥不正确';
	}
	return error.message || `错误码 ${error.code}`;
}

function engineError(message: string) {
	return new ApiError(Status.BadGateway, message, message);
}
