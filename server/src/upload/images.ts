import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Series } from '~server/data/series';
import { inspectImage } from '~server/src/integrations/bangumi/images';
import { assertWritableDirectory } from '~server/src/library/paths';
import { dropUploadSession, findUploadSession } from './session';

/**
 * 图片上传入库。
 *
 * 与视频落位的差别只有两条：目标固定在系列的 `.img/`，产物是**引用**而不是集。
 * 因此这里不做「装配扫描」，只把文件名改好、把引用追加进图集——扫描本来就会跳过
 * 点开头的临时文件，`.img` 里的正式文件则由 `filterImageRefs()` 统一校验。
 *
 * 单张失败只记 `failed`，不影响同批其它图片：用户选了五张、其中一张是改名的文本文件，
 * 另外四张没有理由跟着失败（与 Bangumi 图集下载同一套语义）。
 */

/**
 * 读图片头部用于校验。
 *
 * 只读前 256KiB：PNG 的 IHDR、GIF 的逻辑屏描述符、WebP 的 VP8 头都在几十字节内；
 * JPEG 的 SOF 通常也在 1KB 内，256KiB 给带大 EXIF 的相机图留足余量。
 * **不读整个文件**——上限虽是 8MiB，但没必要为了一张图把 8MiB 全搬进内存。
 */
const HEADER_BYTES = 256 * 1024;

export interface ImageUploadFailure {
	uploadId: string;
	fileName: string;
	message: string;
}

export interface FinalizeImagesResult {
	/** 成功的 `.img/<文件名>` 引用，顺序与 `uploadIds` 一致 */
	created: string[];
	failed: ImageUploadFailure[];
}

async function readHeader(target: string, size: number) {
	const handle = await fs.open(target, 'r');
	try {
		const length = Math.min(size, HEADER_BYTES);
		const buffer = Buffer.alloc(length);
		const { bytesRead } = await handle.read(buffer, 0, length, 0);
		return buffer.subarray(0, bytesRead);
	} finally {
		await handle.close();
	}
}

/** 内容哈希命名：同一张图重复上传、或与 Bangumi 下载的图内容相同时落到同一个文件名 */
async function contentHash(target: string) {
	const hash = createHash('sha256');
	const handle = await fs.open(target, 'r');
	try {
		const buffer = Buffer.alloc(1024 * 1024);
		while (true) {
			const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
			if (bytesRead === 0) {
				break;
			}
			hash.update(buffer.subarray(0, bytesRead));
		}
	} finally {
		await handle.close();
	}
	return hash.digest('hex').slice(0, 16);
}

async function exists(target: string) {
	try {
		await fs.lstat(target);
		return true;
	} catch {
		return false;
	}
}

/**
 * 把一批上传会话落位成图片引用。
 *
 * 每张图的处理顺序：会话有效性（过期/不属于本系列）→ 体积 → magic bytes 与像素上限
 * → 内容哈希命名 → rename → 追加引用。
 *
 * 会话被 `drop` 掉的有两种：成功落位的，以及**内容不可能变图片**的（删掉临时文件，
 * 让用户重选而不是反复重试同一份坏文件）。体积不符的保留会话——那只是还没传完。
 */
export async function finalizeImageUploads(seriesId: string, uploadIds: string[]): Promise<FinalizeImagesResult> {
	const result: FinalizeImagesResult = { created: [], failed: [] };
	const series = await Series.getSeriesById(seriesId);

	for (const uploadId of uploadIds) {
		const session = findUploadSession(uploadId);
		if (!session) {
			result.failed.push({ uploadId, fileName: '', message: '上传会话不存在或已过期' });
			continue;
		}
		if (session.kind !== 'image') {
			result.failed.push({ uploadId, fileName: session.fileName, message: '这个会话不是图片上传' });
			continue;
		}
		// 会话里记的系列才是目标：请求路径上的 seriesId 只用来确认「确实是这个系列」
		if (session.seriesId !== seriesId) {
			result.failed.push({ uploadId, fileName: session.fileName, message: '图片不属于这个系列' });
			continue;
		}

		const stats = await fs.lstat(session.partPath).catch(() => null);
		if (!stats || !stats.isFile()) {
			// 临时文件被删/被换成符号链接：不删会话，用户还能「放弃」或重传
			result.failed.push({
				uploadId,
				fileName: session.fileName,
				message: '临时文件不存在或不是普通文件，请重新上传',
			});
			continue;
		}
		const actual = stats.size;
		if (actual !== session.size) {
			// 还没传完：保留会话与 `.part`，用户可以续传后再提交
			result.failed.push({
				uploadId,
				fileName: session.fileName,
				message: `还没传完（${actual} / ${session.size} 字节）`,
			});
			continue;
		}

		const header = await readHeader(session.partPath, session.size);
		let extension: string;
		try {
			({ extension } = inspectImage(header, ''));
		} catch (error) {
			await fs.rm(session.partPath, { force: true }).catch(() => void 0);
			dropUploadSession(uploadId);
			result.failed.push({
				uploadId,
				fileName: session.fileName,
				message: error instanceof Error ? error.message : String(error),
			});
			continue;
		}

		const reference = `.img/${await contentHash(session.partPath)}${extension}`;
		const target = path.join(session.targetDir, path.basename(reference));
		// 落位前复核目标目录：会话可能存活 30 分钟，期间 `.img` 被换成指向根外的链接只能在这里拦住
		if (path.dirname(path.resolve(target)) !== path.resolve(session.targetDir)) {
			result.failed.push({ uploadId, fileName: session.fileName, message: '图片路径超出目标目录' });
			continue;
		}
		try {
			await assertWritableDirectory(session.targetDir);
		} catch (error) {
			result.failed.push({
				uploadId,
				fileName: session.fileName,
				message: error instanceof Error ? error.message : String(error),
			});
			continue;
		}
		// 同内容已经存在时直接复用：重复上传同一张图应该幂等，而不是 409
		if (!(await exists(target))) {
			await fs.rename(session.partPath, target);
		} else {
			await fs.rm(session.partPath, { force: true }).catch(() => void 0);
		}
		dropUploadSession(uploadId);
		result.created.push(reference);
	}

	if (result.created.length) {
		// `addImages()` 本身幂等且会过滤不存在的引用，这里不需要再校验一遍
		await series.addImages(result.created);
		await series.waitDataSave();
	}

	return result;
}
