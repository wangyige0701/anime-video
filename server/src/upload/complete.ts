import fs from 'node:fs/promises';
import path from 'node:path';
import { Status } from '~shared/http-status';
import { Episode } from '~server/data/episode';
import { Series } from '~server/data/series';
import { ApiError } from '~server/src/error';
import { assertUserWritablePath, assertWritableDirectory } from '~server/src/library/paths';
import { extensionOf, slotTargetName } from '~server/src/library/slots';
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
	await fs.rm(session.partPath, { force: true }).catch(() => void 0);
	dropUploadSession(session.uploadId);
	return reject(message);
}

/**
 * 落位前的校验：体积 → 扩展名 → 容器签名。
 *
 * 三条都在改名之前，失败时磁盘上只有 `.part`，库与已有集不受影响。体积不足保留 `.part`
 * （续传即可）；扩展名/容器不对则连会话一起丢弃——同一个文件重试还是同样的结果。
 *
 * 用 `lstat` 而不是 `stat`：`.part` 必须是**普通文件**。有人把临时文件换成指向系统文件的
 * 符号链接时，`stat` 看到的是目标文件（大小可能正好对上），rename 会把链接搬进季目录。
 */
export async function validateVideoPart(session: UploadSession): Promise<VideoContainer> {
	const stats = await fs.lstat(session.partPath).catch(() => null);
	if (!stats) {
		return reject(`临时文件不存在（可能已被清理）：请放弃后重新上传`);
	}
	if (!stats.isFile()) {
		return reject('临时文件不是普通文件：请放弃这次上传后重试');
	}
	if (stats.size !== session.size) {
		// 保留 `.part`：用户可能只是还没传完，续传即可
		return reject(`文件还没传完（已收 ${stats.size} / ${session.size} 字节）`);
	}

	const extension = path.extname(session.fileName).toLowerCase();
	if (!SERVER.allowedVideoExtensions.includes(extension)) {
		return discardVideoPart(
			session,
			`不支持的扩展名 ${extension || '(无)'}：只接受 ${SERVER.allowedVideoExtensions.join(' / ')}`,
		);
	}

	const container = await detectVideoContainer(session.partPath);
	if (!container) {
		return discardVideoPart(session, `文件内容不是可识别的视频容器（${CONTAINER_HINT}）`);
	}

	return container;
}

export async function finalizeVideoUpload(session: UploadSession): Promise<FinalizeVideoResult> {
	const container = await validateVideoPart(session);

	// 绑定空集占位：文件名改由占位生成，用户选的文件名只用来取扩展名。
	// 这一步必须发生在冲突检查与 rename 之前——落位的名字就是最终名字。
	const season = session.slotId && session.seasonId ? await Series.getSeasonById(session.seasonId) : null;
	const slot = season && session.slotId ? await season.findSlot(session.slotId) : void 0;
	const fileName = slot ? slotTargetName(slot, extensionOf(session.fileName)) : session.fileName;

	const target = path.join(session.targetDir, fileName);
	assertUserWritablePath(target);
	// 文件名已在会话创建时归一化（不含分隔符），这里再确认一次「拼出来仍落在目标目录」
	if (path.dirname(path.resolve(target)) !== path.resolve(session.targetDir)) {
		throw new ApiError(Status.Failed, '文件路径超出目标目录', '文件路径超出目标目录');
	}
	// 会话可能存活 30 分钟，期间目标目录被换成指向根外的链接只能在这里拦住
	await assertWritableDirectory(session.targetDir);

	if (await exists(target)) {
		// 不自动加 `-1`：静默改名会让用户找不到刚传的东西。保留 `.part`，
		// 用户删掉同名文件后可以原样重试 complete
		throw new ApiError(
			Status.Conflict,
			`「${fileName}」已存在：删掉同名文件后重试，或放弃这次上传`,
			`「${fileName}」已存在：删掉同名文件后重试，或放弃这次上传`,
		);
	}

	await fs.rename(session.partPath, target);
	dropUploadSession(session.uploadId);

	// 扫描是唯一把文件变成实体的路径；这里只装配这个系列，不动其它系列
	await Series.updateSeries(session.seriesId);

	const series = await Series.getSeriesById(session.seriesId);
	// updateSeries 已重扫该系列并等待每个季的集扫描完成：直接读同一轮结果，
	// 不再调用 `Season.getAllSeasons()` / `Episode.getAllEpisodes()` 重复扫描。
	for (const season of await series.seasons) {
		for (const episode of await season.episodes) {
			if (path.resolve(episode.getDirectory()) === path.resolve(target)) {
				// 本地上传的片源标识固定为 `upload`：与网络片源一样留着追溯，也让「换源会不会重复」
				// 这类判断有据可依。扫描给的默认值只是空串（来源未知）。
				// `sourceId` 是异步 getter：直接取反恒为 false（Promise 恒真），必须 await 后判断
				if (!(await episode.sourceId)) {
					await episode.updateSourceId('upload');
				}
				if (slot && season) {
					// 官方标题/类型从占位搬过来，最后消占位：文件已经落位，这一步只影响资料
					if (slot.title) {
						await episode.updateTitle(slot.title);
					}
					await episode.updateKind(slot.kind);
					await season.consumeSlot(slot.id);
				}
				await episode.waitDataSave();
				return {
					episodeId: await episode.id,
					path: episode.getDirectory(),
					fileName,
					container,
				};
			}
		}
	}

	const message = `文件已保存，但扫描没有登记成集（可能扩展名不在白名单）：请在详情页刷新查看`;
	throw new ApiError(Status.InternalServerError, message, message);
}
