import type { FinalizeImagesResult, ImageUploadFailure } from '@/@types/upload';
import { completeImageUploads, createUploadSession, deleteUploadSession, putUploadChunk } from '@/api/upload';
import { getApiErrorMessage } from '@/utils/apiError';
import { imageRefToPath } from '@/utils/series';

/**
 * 批量上传图片到系列的 `.img` 并写进图集。
 *
 * 与视频上传共用同一套会话与分片（`api/upload.ts`），差别只有两处：
 * - 分片大小用服务端下发的 1MiB（图片本来就只有几百 KB 到几 MB），不由前端决定；
 * - 完成不是「登记一集」，而是把一批 `uploadId` 交给 `POST /series/:id/images/upload`，
 *   由服务端嗅探内容、按内容哈希命名，再追加引用。
 *
 * 单张失败不影响整批：用户选了五张、其中一张是改名的文本文件，另外四张没有理由跟着失败
 * （与服务端 `finalizeImageUploads()` 的语义一致）。
 */

/** 一次最多提交多少张：与服务端 `imageUploadCompleteSchema` 的上限一致 */
export const IMAGE_UPLOAD_MAX = 20;

/** 单片重试次数：网络抖动不该让整张图从头再来 */
const CHUNK_ATTEMPTS = 3;

export interface ImageBatchProgress {
	/** 已处理完（含失败）的图片数 */
	done: number;
	total: number;
	/** 正在传的文件名 */
	fileName: string;
	/** 当前文件已传字节 */
	fileBytes: number;
	fileSize: number;
}

export interface ImageBatchResult {
	/** 落位后的绝对路径（与 `series.images` 一致），可直接并入图集顺序 */
	images: string[];
	failed: ImageUploadFailure[];
}

function messageOf(error: unknown, fallback: string) {
	return getApiErrorMessage(error) || fallback;
}

/** 单片重试：偏移由服务端按 `index × chunkSize` 校验，重发同一片是安全的 */
async function putChunkWithRetry(uploadId: string, index: number, chunk: Blob) {
	let lastError: unknown;
	for (let attempt = 0; attempt < CHUNK_ATTEMPTS; attempt++) {
		try {
			return await putUploadChunk(uploadId, index, chunk);
		} catch (error) {
			lastError = error;
			if (attempt < CHUNK_ATTEMPTS - 1) {
				await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
			}
		}
	}
	throw lastError;
}

/** 顺序写完整份文件；`onBytes` 按片回调已写字节，用于进度 */
async function sendChunks(uploadId: string, chunkSize: number, file: File, onBytes: (bytes: number) => void) {
	const total = Math.ceil(file.size / chunkSize);
	for (let index = 0; index < total; index++) {
		const from = index * chunkSize;
		const to = Math.min(from + chunkSize, file.size);
		await putChunkWithRetry(uploadId, index, file.slice(from, to));
		onBytes(to);
	}
}

/**
 * 上传一批图片。
 *
 * @param seriesId 目标系列（服务端按它反查 `.img`，客户端给不了路径）
 * @param seriesPath 系列绝对路径，用来把返回的引用拼成绝对路径
 * @param files 浏览器选中的文件
 * @param onProgress 进度回调（按文件 + 按片）
 */
export async function uploadSeriesImages(
	seriesId: string,
	seriesPath: string,
	files: File[],
	onProgress?: (progress: ImageBatchProgress) => void,
): Promise<ImageBatchResult> {
	const result: ImageBatchResult = { images: [], failed: [] };
	const total = files.length;
	/** 传完但还没入库的会话，顺序与 `files` 一致 */
	const uploaded: Array<{ uploadId: string; fileName: string }> = [];

	for (const [index, file] of files.entries()) {
		const report = (fileBytes: number) =>
			onProgress?.({
				done: index,
				total,
				fileName: file.name,
				fileBytes,
				fileSize: file.size,
			});
		report(0);
		/** 会话可能已经建好：失败时要删掉，否则它占着 30 分钟内存与一个 `.part` */
		let uploadId = '';
		try {
			const created = await createUploadSession({
				kind: 'image',
				seriesId,
				fileName: file.name,
				size: file.size,
			});
			uploadId = created.uploadId;
			await sendChunks(created.uploadId, created.chunkSize, file, report);
			uploaded.push({ uploadId: created.uploadId, fileName: file.name });
		} catch (error) {
			if (uploadId) {
				await deleteUploadSession(uploadId).catch(() => undefined);
			}
			result.failed.push({ uploadId, fileName: file.name, message: messageOf(error, '上传失败') });
		}
		onProgress?.({ done: index + 1, total, fileName: '', fileBytes: 0, fileSize: 0 });
	}

	if (!uploaded.length) {
		return result;
	}

	try {
		const finalized: FinalizeImagesResult = await completeImageUploads(
			seriesId,
			uploaded.map((item) => item.uploadId),
		);
		result.images = finalized.created.map((reference) => imageRefToPath(seriesPath, reference));
		result.failed.push(...finalized.failed);
	} catch (error) {
		// 入库整体失败（网络中断、系列被删）：逐张报失败，并清掉还活着的会话
		const message = messageOf(error, '图片入库失败');
		for (const item of uploaded) {
			result.failed.push({ uploadId: item.uploadId, fileName: item.fileName, message });
		}
		await Promise.all(uploaded.map((item) => deleteUploadSession(item.uploadId).catch(() => undefined)));
	}

	return result;
}
