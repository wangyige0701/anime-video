import fs from 'node:fs/promises';
import type { Readable } from 'node:stream';
import { Status } from '~shared/http-status';
import { ApiError } from '~server/src/error';
import { requireUploadSession, touchUploadSession, withUploadSessionLock, type UploadSession } from './session';

/**
 * 分片写入。
 *
 * 三条硬规则：
 * 1. **按偏移对位**：`index * chunkSize` 必须等于文件当前大小。乱序写会留下空洞，
 *    而空洞在视频里就是「能播但放到中间卡死」，比直接失败更难查。
 * 2. **流式追加**：不在内存聚合，用 FileHandle 逐块写；1GB 文件的最后一片也不该占 1GB 内存。
 * 3. **超量回滚**：写到一半发现超过本片应有的字节数，把文件截回写前长度——否则一个
 *    异常的 PUT 会让后续所有分片的偏移全部错位。
 *
 * 磁盘大小是唯一事实：内存里的 `received` 只用于快速返回，进入临界区后先用 `stat` 校正，
 * 有人手工删过 `.part` 或进程重启过（内存清零但文件还在）都以文件为准。
 */

export interface WriteChunkResult {
	/** 累计已写字节（含本片） */
	received: number;
	/** 本片实际写入的字节 */
	written: number;
}

function conflict(message: string): never {
	throw new ApiError(Status.Conflict, message, message);
}

function reject(message: string): never {
	throw new ApiError(Status.Failed, message, message);
}

/**
 * 临时文件状态：不存在返回 null。
 *
 * 用 `lstat` 而不是 `stat`：`.part` 可能被人换成指向别处的符号链接，`stat` 会看到目标文件
 * 的大小并把偏移校验放过去，随后 `open('a')` 直接把分片追加到那个文件上。
 */
async function partStats(target: string) {
	try {
		return await fs.lstat(target);
	} catch {
		return null;
	}
}

export async function writeUploadChunk(
	uploadId: string,
	index: number,
	source: Readable,
	now = Date.now(),
): Promise<WriteChunkResult> {
	if (!Number.isInteger(index) || index < 0) {
		return reject('分片序号必须是非负整数');
	}

	// 同一会话的写入排队：并发 PUT 会读到同一个 received，两片都通过校验却按到达顺序拼接
	return withUploadSessionLock(uploadId, async () => {
		const session = requireUploadSession(uploadId, now);
		return appendChunk(session, index, source, now);
	});
}

async function appendChunk(
	session: UploadSession,
	index: number,
	source: Readable,
	now: number,
): Promise<WriteChunkResult> {
	const expected = index * session.chunkSize;
	if (expected > session.size) {
		return reject(`分片序号超出范围：第 ${index} 片已经超过声明的总大小`);
	}

	// 先探测再 open：偏移不对时不该顺手创建一个空 `.part`（那会让「还没开始传」
	// 和「传错了位置」都留下同一个空文件，清理时也分不清）
	const stats = await partStats(session.partPath);
	if (stats && !stats.isFile()) {
		return reject('临时文件不是普通文件：请放弃这次上传后重试');
	}
	const actual = stats?.size ?? 0;
	session.received = actual;
	if (actual !== expected) {
		return conflict(`分片顺序不对：第 ${index} 片应从第 ${expected} 字节开始，当前文件已有 ${actual} 字节`);
	}
	if (actual >= session.size) {
		return reject('文件已经上传完成，不需要继续写分片');
	}

	const handle = await fs.open(session.partPath, 'a');
	try {
		// 本片最多写到总大小：最后一片通常不满 chunkSize
		const limit = Math.min(session.chunkSize, session.size - actual);
		let written = 0;
		let completed = false;

		try {
			for await (const raw of source) {
				const chunk = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as Uint8Array);
				if (chunk.length === 0) {
					continue;
				}
				if (written + chunk.length > limit) {
					return reject(
						`分片过大：第 ${index} 片最多 ${session.chunkSize} 字节（本片剩余 ${limit - written}）`,
					);
				}
				await handle.write(chunk);
				written += chunk.length;
			}
			completed = true;
		} finally {
			// 中途失败（超量、流中断）必须截回写前长度：`a` 模式是追加，
			// 留着半片数据会让后续所有分片的偏移全部错位
			if (!completed) {
				await handle.truncate(actual).catch(() => undefined);
				session.received = actual;
			}
		}

		if (written === 0) {
			return reject('分片内容为空');
		}

		session.received = actual + written;
		touchUploadSession(session, now);
		return { received: session.received, written };
	} finally {
		await handle.close();
	}
}
