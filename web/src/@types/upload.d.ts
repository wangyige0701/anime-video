/**
 * 上传接口（会话、分片、完成）。
 *
 * 与服务端 `server/src/schema/upload.ts` 和 `controller/UploadController.ts` 对应；
 * 这里只声明链路要用的字段，不复制校验规则。
 */

import type { Episode, LibraryIdMap } from '~types/videos';

export type UploadKind = 'video' | 'image';

/**
 * 创建会话：video 挂季，image 挂系列。
 *
 * `replaceEpisodeId` 有值表示「给这一集换片源」：不新增集，落位后旧文件进回收目录、
 * 旧 id 上的绑定迁到新 id。`sourceId` 是片源标识（本地上传 `upload`，网络片源 `mikan:<infohash>`）。
 */
export type UploadSessionCreateInput =
	| {
			kind: 'video';
			seasonId: string;
			fileName: string;
			size: number;
			replaceEpisodeId?: string;
			/** 绑定空集占位：落位时文件名由占位生成，完成后占位消失 */
			slotId?: string;
			sourceId?: string;
	  }
	| { kind: 'image'; seriesId: string; fileName: string; size: number };

export interface UploadSessionCreated {
	uploadId: string;
	chunkSize: number;
	/** 毫秒时间戳；从最后一次活动算，写分片会续期 */
	expiresAt: number;
	uploadedBytes: number;
}

export interface UploadSessionView {
	uploadId: string;
	kind: UploadKind;
	fileName: string;
	size: number;
	chunkSize: number;
	uploadedBytes: number;
	expiresAt: number;
	/** 换源会话的目标集；普通上传为 null */
	replaceEpisodeId: string | null;
}

export interface UploadChunkResult {
	received: number;
}

/** 换源结果：旧 id、迁移后的集与需要立刻应用的 id 映射 */
export interface ReplaceVideoInfo {
	oldEpisodeId: string;
	episode: Episode;
	idMapPatch: LibraryIdMap;
	/** 旧文件是否已移入回收目录；false 表示移动失败且旧文件留在原位 */
	trashed: boolean;
}

export interface FinalizeVideoResult {
	episodeId: string;
	path: string;
	fileName: string;
	container: string;
	/** 换源时才有；新增集时缺省 */
	replace?: ReplaceVideoInfo;
}

export interface ImageUploadFailure {
	uploadId: string;
	fileName: string;
	message: string;
}

export interface FinalizeImagesResult {
	created: string[];
	failed: ImageUploadFailure[];
}
