/**
 * 上传接口（会话、分片、完成）。
 *
 * 与服务端 `server/src/schema/upload.ts` 和 `controller/UploadController.ts` 对应；
 * 这里只声明链路要用的字段，不复制校验规则。
 */

export type UploadKind = 'video' | 'image';

/** 创建会话：video 挂季，image 挂系列 */
export type UploadSessionCreateInput =
	| { kind: 'video'; seasonId: string; fileName: string; size: number }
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
}

export interface UploadChunkResult {
	received: number;
}

export interface FinalizeVideoResult {
	episodeId: string;
	path: string;
	fileName: string;
	container: string;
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
