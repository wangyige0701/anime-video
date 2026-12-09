import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { Status } from '~shared/http-status';
import { UPLOAD_ACTIVE_SESSION_MAX, UPLOAD_SESSION_TTL_MS } from '~shared/upload-limits';
import { ApiError } from '~server/src/error';

/**
 * 上传会话表（**只在进程内存**）。
 *
 * 磁盘上只有 `.part` 临时文件，没有会话状态：服务重启后旧 `uploadId` 一律 410，
 * 前端提示重新上传。不做跨重启续传是设计里定过的取舍——落盘状态要维护版本、清理与
 * 半死会话，而用户重开一次上传的成本远低于此。
 *
 * 会话不碰数据层：目标目录由 controller 解析后传进来，这样「解析目标 + 越权拒绝」
 * 能单独测，会话表也能单独测。
 */

export type UploadKind = 'video' | 'image';

export interface UploadSession {
	uploadId: string;
	kind: UploadKind;
	/** 所属系列：落位后要用它触发一次装配（`Series.updateSeries`） */
	seriesId: string;
	/** 所属季：只有 `kind=video` 有；图片挂在系列上 */
	seasonId?: string;
	/** 换源时被替换的集 id；有值表示这次上传是「给这一集换片源」而不是「新增一集」 */
	replaceEpisodeId?: string;
	/** 绑定到空集占位；落位时文件名由占位生成，完成后占位被消掉 */
	slotId?: string;
	/** 新片源的标识（`mikan:<infohash>` / `upload`）；新增时写空串表示来源未知 */
	sourceId?: string;
	/** 落位目标目录（绝对路径，调用方已过 `assertWritableDirectory`） */
	targetDir: string;
	/** 临时文件完整路径：`<目标>/.upload-<uploadId>.part` 或 `.replace-<集 id>.part` */
	partPath: string;
	/** 归一化后的最终文件名（不含目录） */
	fileName: string;
	/** 声明的总字节数 */
	size: number;
	/** 单片字节数，由服务端决定，前端必须按它切 */
	chunkSize: number;
	/** 已累计写入的字节数 */
	received: number;
	createdAt: number;
	/** 最后一次活动时间；TTL 从这里算，长上传不会中途过期 */
	lastActiveAt: number;
}

export interface CreateUploadSessionInput {
	kind: UploadKind;
	seriesId: string;
	seasonId?: string;
	replaceEpisodeId?: string;
	slotId?: string;
	sourceId?: string;
	targetDir: string;
	fileName: string;
	size: number;
	chunkSize: number;
}

const sessions = new Map<string, UploadSession>();

/**
 * 换源目标占用表：`episodeId → uploadId`。
 *
 * 同一集同时只允许一个换源任务。两个任务并行时，后一个的 `.part` 与 rename 会踩到
 * 前一个刚写好的文件（旧文件已被移走、新名字又被占），结果两个都没法收尾。
 */
const replaceOwners = new Map<string, string>();

/**
 * 换源的临时文件名。
 *
 * 与普通上传用 `.upload-<uploadId>.part` 区分开：名字里带集 id 才能让「这一集正在被换源」
 * 在目录里一眼可见（用户手工清理残留文件时也能对上号）。
 */
export function replacePartPath(targetDir: string, episodeId: string) {
	return path.join(targetDir, `.replace-${episodeId}.part`);
}

/**
 * 每个会话一把串行锁。
 *
 * 分片写入是「读 received → 写盘 → 更新 received」，两个并发 PUT 会读到同一个 received，
 * 结果两片都通过偏移校验、文件里却按到达顺序拼接。前端是顺序传的，但网络重试、
 * 用户开两个标签页都能造出并发——这里用 Promise 链把同一会话的写入排队。
 */
const locks = new Map<string, Promise<unknown>>();

/** 会话有效期：从最后一次活动算 */
export function expiresAtOf(session: UploadSession) {
	return session.lastActiveAt + UPLOAD_SESSION_TTL_MS;
}

function expired(session: UploadSession, now: number) {
	return now >= expiresAtOf(session);
}

/** 清掉过期会话并返回删除数量；写分片与创建会话时顺手调用，不需要定时器 */
export function pruneUploadSessions(now = Date.now()) {
	let removed = 0;
	for (const [id, session] of sessions) {
		if (expired(session, now)) {
			sessions.delete(id);
			releaseReplaceOwner(id);
			removed++;
		}
	}
	return removed;
}

/** 会话结束后释放换源占用：只在占用者就是它自己时删，避免误删新会话 */
function releaseReplaceOwner(uploadId: string) {
	for (const [episodeId, owner] of replaceOwners) {
		if (owner === uploadId) {
			replaceOwners.delete(episodeId);
		}
	}
}

/** 这一集当前的换源占用者；返回 null 表示没有进行中的换源 */
export function replaceOwnerOf(episodeId: string) {
	const owner = replaceOwners.get(episodeId);
	return owner && sessions.has(owner) ? owner : null;
}

/**
 * 创建会话。
 *
 * `targetDir` 必须先由调用方校验（存在、可写、不是 `.data`）；这里只负责生成 id 与临时路径。
 * 超过上限时先清过期，仍然满就 429——不是「配额」，是防止无界内存。
 */
export function createUploadSession(input: CreateUploadSessionInput, now = Date.now()): UploadSession {
	pruneUploadSessions(now);
	if (sessions.size >= UPLOAD_ACTIVE_SESSION_MAX) {
		throw new ApiError(
			Status.TooManyRequests,
			'同时进行的上传过多，请等前面的上传结束或取消后再试',
			'同时进行的上传过多，请等前面的上传结束或取消后再试',
		);
	}
	if (input.replaceEpisodeId && replaceOwnerOf(input.replaceEpisodeId)) {
		throw new ApiError(
			Status.Conflict,
			'这一集已经有一个换源任务在进行，请等它结束或先放弃',
			'这一集已经有一个换源任务在进行，请等它结束或先放弃',
		);
	}
	const uploadId = randomUUID().replace(/-/g, '');
	const session: UploadSession = {
		uploadId,
		kind: input.kind,
		seriesId: input.seriesId,
		...(input.seasonId ? { seasonId: input.seasonId } : {}),
		...(input.replaceEpisodeId ? { replaceEpisodeId: input.replaceEpisodeId } : {}),
		...(input.slotId ? { slotId: input.slotId } : {}),
		...(input.sourceId ? { sourceId: input.sourceId } : {}),
		targetDir: input.targetDir,
		partPath: input.replaceEpisodeId
			? replacePartPath(input.targetDir, input.replaceEpisodeId)
			: path.join(input.targetDir, `.upload-${uploadId}.part`),
		fileName: input.fileName,
		size: input.size,
		chunkSize: input.chunkSize,
		received: 0,
		createdAt: now,
		lastActiveAt: now,
	};
	sessions.set(uploadId, session);
	if (input.replaceEpisodeId) {
		replaceOwners.set(input.replaceEpisodeId, uploadId);
	}
	return session;
}

/**
 * 取会话。
 *
 * 过期与「从来没有过」必须区分：前者 410（重传即可），后者 404（客户端传错了 id）。
 * 混成一个码会让前端无法决定是「提示续传失败」还是「程序出错」。
 */
export function requireUploadSession(uploadId: string, now = Date.now()): UploadSession {
	const session = sessions.get(uploadId);
	if (!session) {
		throw new ApiError(Status.NotFound, '上传会话不存在', '上传会话不存在');
	}
	if (expired(session, now)) {
		sessions.delete(uploadId);
		throw new ApiError(
			Status.Gone,
			'上传会话已过期（30 分钟无活动），请重新开始上传',
			'上传会话已过期（30 分钟无活动），请重新开始上传',
		);
	}
	return session;
}

/**
 * 取会话（不抛错版本）。
 *
 * 只给「放弃上传」用：会话过期后用户仍可能点「取消」，那时不该回 410 让前端以为
 * 取消失败——要删的东西本来就不在了，按成功处理。
 */
export function findUploadSession(uploadId: string, now = Date.now()): UploadSession | null {
	const session = sessions.get(uploadId);
	if (!session) {
		return null;
	}
	if (expired(session, now)) {
		sessions.delete(uploadId);
		return null;
	}
	return session;
}

/** 续期：写分片成功后调用，避免长上传在 30 分钟处被判过期 */
export function touchUploadSession(session: UploadSession, now = Date.now()) {
	session.lastActiveAt = now;
}

/** 放弃会话：调用方负责删 `.part`，这里只管内存 */
export function dropUploadSession(uploadId: string) {
	locks.delete(uploadId);
	releaseReplaceOwner(uploadId);
	return sessions.delete(uploadId);
}

/**
 * 同一会话的写入串行化。
 *
 * 前一个任务失败不影响后一个继续排队（`then(task, task)`），否则一次失败会让后续分片
 * 全部吊死在 rejected 链上。
 */
export function withUploadSessionLock<T>(uploadId: string, task: () => Promise<T>): Promise<T> {
	const previous = locks.get(uploadId) ?? Promise.resolve();
	const next = previous.then(task, task);
	// 锁本身不抛出：否则 unhandled rejection；错误由 `next` 的调用方拿
	locks.set(
		uploadId,
		next.catch(() => void 0),
	);
	return next;
}

/** 当前会话数（测试与诊断用，不对外暴露） */
export function uploadSessionCount() {
	return sessions.size;
}

/** 清空会话表；测试用例之间必须调用，否则会话跨用例泄漏 */
export function resetUploadSessions() {
	sessions.clear();
	locks.clear();
	replaceOwners.clear();
}
