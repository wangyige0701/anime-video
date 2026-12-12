import type { ImagePruneJob, ImagePruneScan } from '~types/videos';
import { AxiosRequest } from 'axios-useful';
import { ServerRoot } from '~shared/server-route-config';
import { API } from '@/api';

/**
 * 零引用图片的扫描与清理。
 *
 * 三步分开是有意的：扫描只读、清理要人确认、进度靠轮询。
 * 删除入口只接收 `seriesId + .img/<文件名>`，服务端复核后才删（前端给不出任意路径）。
 */
export function scanUnusedImages() {
	return API.get<any, ImagePruneScan>(`${ServerRoot.DATA}/images/unused`, {
		retry: { count: 1, delay: 300 },
	});
}

export function pruneUnusedImages(items: Array<{ seriesId: string; name: string }>) {
	return API.post<any, ImagePruneJob>(`${ServerRoot.DATA}/images/unused/prune`, { items });
}

export function getPruneJob(jobId: string) {
	return API.get<any, ImagePruneJob>(`${ServerRoot.DATA}/images/unused/prune/${jobId}`, {
		single: { type: AxiosRequest.Single.PREV },
	});
}
