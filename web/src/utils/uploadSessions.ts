/**
 * 未完成上传的登记表（**只在内存**，不落盘）。
 *
 * 用途只有一个：关掉上传对话框后再打开，还能认出「同一个文件上次传到一半」，
 * 从而走续传而不是从头再来。键由「季 id + 文件名 + 字节数」组成——三者一致才可能是
 * 同一个文件（同名不同大小必然是另一个文件）；换源再额外带目标集 id，
 * 否则同一季里「给第 1 集换源」和「给第 2 集换源」上传同一份文件会互相覆盖登记。
 *
 * 为什么不写 localStorage：`@/storage` 是业务数据的统一入口，为一份几分钟就过期的
 * 会话加一张表不划算；刷新页面后找回的需求也很弱（服务端会话本来就会在 30 分钟后过期）。
 * 刷新即忘记是本模块的**有意行为**，不要改成持久化。
 */

export interface PendingUpload {
	uploadId: string;
	seasonId: string;
	fileName: string;
	size: number;
	chunkSize: number;
	/** 换源目标集；普通上传为空串 */
	replaceEpisodeId?: string;
}

const pending = new Map<string, PendingUpload>();

/** 键：同一季里同名同大小的文件视为同一份；换源再按目标集区分 */
export function pendingKey(seasonId: string, fileName: string, size: number, replaceEpisodeId = '') {
	const scope = replaceEpisodeId ? `${seasonId}#${replaceEpisodeId}` : seasonId;
	return `${scope}:${fileName}:${size}`;
}

export function rememberPending(upload: PendingUpload) {
	pending.set(pendingKey(upload.seasonId, upload.fileName, upload.size, upload.replaceEpisodeId), upload);
}

export function findPending(
	seasonId: string,
	fileName: string,
	size: number,
	replaceEpisodeId = '',
): PendingUpload | null {
	return pending.get(pendingKey(seasonId, fileName, size, replaceEpisodeId)) ?? null;
}

export function forgetPending(seasonId: string, fileName: string, size: number, replaceEpisodeId = '') {
	pending.delete(pendingKey(seasonId, fileName, size, replaceEpisodeId));
}

/** 测试与调试用 */
export function clearPendingUploads() {
	pending.clear();
}
