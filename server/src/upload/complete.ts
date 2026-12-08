import fs from 'node:fs/promises';
import path from 'node:path';
import { Status } from '~shared/http-status';
import { Episode } from '~server/data/episode';
import { Season } from '~server/data/season';
import { Series } from '~server/data/series';
import { ApiError } from '~server/src/error';
import { assertUserWritablePath } from '~server/src/library/paths';
import { CONTAINER_HINT, detectVideoContainer, type VideoContainer } from './container';
import { dropUploadSession, type UploadSession } from './session';

/**
 * 视频落位。
 *
 * 顺序是刻意的：**先验证、再改名、最后装配**。任何一步在改名之前失败，磁盘上都只有
 * 一个点开头的 `.part`，库与已有集完全不受影响；改名之后才可能留下「文件在、库没登记」，
 * 那种情况由下一次扫描自愈，所以失败时只报 500 并提示刷新，**不回滚删文件**——
 * 删掉一个已经完整传完的视频，比让用户点一次刷新糟得多。
 *
 * 「新增一集」与「换源」共用这里的校验段（`validateVideoPart()`），只有改名之后的
 * 落库方式不同：新增靠扫描登记，换源要走 id 迁移（见 `replace.ts`）。
 */

const SERVER = __APP_CONFIG__.server;

export interface FinalizeVideoResult {
	episodeId: string;
	/** 落位后的绝对路径 */
	path: string;
	fileName: string;
	container: VideoContainer;
	/** 换源时的附加信息；新增集时没有该字段 */
	replace?: ReplacedVideoInfo;
}

/** 换源结果：旧 id、迁移后的集与新片的 id 映射 */
export interface ReplacedVideoInfo {
	oldEpisodeId: string;
	episode: Awaited<ReturnType<Episode['getValue']>>;
	/** 只含本次 old→new 的增量，`generatedAt` 用于前端判断是否需要应用 */
	idMapPatch: {
		generatedAt: string;
		series: Record<string, string>;
		seasons: Record<string, string>;
		episodes: Record<string, string>;
	};
	/** 旧文件是否已移入回收目录；false 表示移动失败且旧文件留在原位 */
	trashed: boolean;
}

/** 文件大小；不存在按 0，交给调用方判断「没传完」 */
export async function sizeOf(target: string) {
	try {
		return (await fs.stat(target)).size;
	} catch {
		return 0;
	}
}

/**
 * 只读文件头 16 字节。
 *
 * **不能用 `fs.readFile`**：那会把整个文件读进内存，一个 4GB 视频直接撑爆堆。
 * 用句柄按位置读，读多少取多少。
 */
async function readHeader(target: string) {
	const handle = await fs.open(target, 'r');
	try {
		const buffer = Buffer.alloc(16);
		const { bytesRead } = await handle.read(buffer, 0, 16, 0);
		return buffer.subarray(0, bytesRead);
	} finally {
		await handle.close();
	}
}

/** `lstat` 判存在：不跟随符号链接，也不能把悬空链接当成「不存在」 */
export async function exists(target: string) {
	try {
		await fs.lstat(target);
		return true;
	} catch {
		return false;
	}
}

function reject(message: string): never {
	throw new ApiError(Status.Failed, message, message);
}

/** 容器不认或扩展名不在白名单：文件本身有问题，重试同一份文件没有意义，清掉临时文件 */
export async function discardVideoPart(session: UploadSession, message: string): Promise<never> {
	await fs.rm(session.partPath, { force: true }).catch(() => undefined);
	dropUploadSession(session.uploadId);
	return reject(message);
}

/**
 * 落位前的校验：体积 → 扩展名 → 容器签名。
 *
 * 三条都在改名之前，失败时磁盘上只有 `.part`，库与已有集不受影响。体积不足保留 `.part`
 * （续传即可）；扩展名/容器不对则连会话一起丢弃——同一个文件重试还是同样的结果。
 */
export async function validateVideoPart(session: UploadSession): Promise<VideoContainer> {
	const actual = await sizeOf(session.partPath);
	if (actual !== session.size) {
		// 保留 `.part`：用户可能只是还没传完，续传即可
		return reject(`文件还没传完（已收 ${actual} / ${session.size} 字节）`);
	}

	const extension = path.extname(session.fileName).toLowerCase();
	if (!SERVER.allowedVideoExtensions.includes(extension)) {
		return discardVideoPart(
			session,
			`不支持的扩展名 ${extension || '(无)'}：只接受 ${SERVER.allowedVideoExtensions.join(' / ')}`,
		);
	}

	const header = await readHeader(session.partPath);
	const container = detectVideoContainer(header);
	if (!container) {
		return discardVideoPart(session, `文件内容不是可识别的视频容器（${CONTAINER_HINT}）`);
	}

	return container;
}

export async function finalizeVideoUpload(session: UploadSession): Promise<FinalizeVideoResult> {
	const container = await validateVideoPart(session);

	const target = path.join(session.targetDir, session.fileName);
	assertUserWritablePath(target);

	if (await exists(target)) {
		// 不自动加 `-1`：静默改名会让用户找不到刚传的东西。保留 `.part`，
		// 用户删掉同名文件后可以原样重试 complete
		throw new ApiError(
			Status.Conflict,
			`「${session.fileName}」已存在：删掉同名文件后重试，或放弃这次上传`,
			`「${session.fileName}」已存在：删掉同名文件后重试，或放弃这次上传`,
		);
	}

	await fs.rename(session.partPath, target);
	dropUploadSession(session.uploadId);

	// 扫描是唯一把文件变成实体的路径；这里只装配这个系列，不动其它系列
	await Series.updateSeries(session.seriesId);

	const series = await Series.getSeriesById(session.seriesId);
	for (const season of await Season.getAllSeasons(series)) {
		for (const episode of await Episode.getAllEpisodes(season)) {
			if (path.resolve(episode.getDirectory()) === path.resolve(target)) {
				// 本地上传的片源标识固定为 `upload`：与网络片源一样留着追溯，也让「换源会不会重复」
				// 这类判断有据可依。扫描给的默认值只是空串（来源未知）。
				if (!episode.sourceId) {
					await episode.updateSourceId('upload');
					await episode.waitDataSave();
				}
				return {
					episodeId: await episode.id,
					path: episode.getDirectory(),
					fileName: session.fileName,
					container,
				};
			}
		}
	}

	const message = `文件已保存，但扫描没有登记成集（可能扩展名不在白名单）：请在详情页刷新查看`;
	throw new ApiError(Status.InternalServerError, message, message);
}
