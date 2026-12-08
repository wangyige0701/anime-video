import type {
	FinalizeImagesResult,
	FinalizeVideoResult,
	UploadChunkResult,
	UploadSessionCreateInput,
	UploadSessionCreated,
	UploadSessionView,
} from '@/@types/upload';
import { AxiosRequest } from 'axios-useful';
import { ServerRoot } from '~shared/server-route-config';
import { API } from '@/api';

/**
 * 上传链路的前端接口。
 *
 * 分片用 `application/octet-stream` 裸字节：服务端按 `index × chunkSize` 对位，
 * 不走 multipart（一套会话、一套体积限制、一套审计，图片与视频共用）。
 *
 * **不要设置 `single: PREV`**：分片本来就是连续写同一个 URL，PREV 会把第二片拒掉。
 *
 * 全部带 `silentError`：错误由上传对话框**就地**显示（进度区下方那行红字）。
 * 不静默的话，同一条原因会弹两次——一次浮层、一次对话框里。
 */

export function createUploadSession(input: UploadSessionCreateInput) {
	return API.post<any, UploadSessionCreated>(`${ServerRoot.DATA}/upload/sessions`, input, { silentError: true });
}

/** 续传前的状态：`uploadedBytes` 决定从第几片继续 */
export function getUploadSession(uploadId: string) {
	return API.get<any, UploadSessionView>(`${ServerRoot.DATA}/upload/sessions/${uploadId}`, { silentError: true });
}

/**
 * 写一片。
 *
 * 每片一个请求，天然带重试粒度；进度按「已完成片数 × chunkSize」算，
 * 不需要 `onUploadProgress`（8MiB 一片在局域网上通常一两秒）。
 */
export function putUploadChunk(uploadId: string, index: number, chunk: Blob) {
	return API.put<any, UploadChunkResult>(`${ServerRoot.DATA}/upload/sessions/${uploadId}/chunks/${index}`, chunk, {
		headers: { 'Content-Type': 'application/octet-stream' },
		silentError: true,
	});
}

/** 视频完成：校验容器并落位成集 */
export function completeVideoUpload(uploadId: string) {
	return API.post<any, FinalizeVideoResult>(`${ServerRoot.DATA}/upload/sessions/${uploadId}/complete`, undefined, {
		silentError: true,
	});
}

/** 图片入库：把一批已传完的会话写进系列图集 */
export function completeImageUploads(seriesId: string, uploadIds: string[]) {
	return API.post<any, FinalizeImagesResult>(
		`${ServerRoot.DATA}/series/${seriesId}/images/upload`,
		{ uploadIds },
		{
			silentError: true,
		},
	);
}

/** 放弃上传：删临时文件并丢会话 */
export function deleteUploadSession(uploadId: string) {
	return API.delete<any, { deleted: boolean }>(`${ServerRoot.DATA}/upload/sessions/${uploadId}`, {
		silentError: true,
	});
}
