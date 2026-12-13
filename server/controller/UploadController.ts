import fs from 'node:fs/promises';
import path from 'node:path';
import type Koa from 'koa';
import { Context, Controller, HttpMethod, Inject, Singleton } from 'koa-use-decorator-router';
import { ServerRoot } from '~shared/server-route-config';
import { Status } from '~shared/http-status';
import { IMAGE_DIR_NAME } from '~shared/library-dirs';
import { UPLOAD_CHUNK_SIZE_IMAGE, UPLOAD_CHUNK_SIZE_VIDEO } from '~shared/upload-limits';
import { Series } from '~server/data/series';
import { Validate } from '~server/decorators/validate';
import { ApiError } from '~server/src/error';
import { normalizeEntryName } from '~server/src/library/names';
import { assertWritableDirectory, ensureHidden } from '~server/src/library/paths';
import { rateLimiter } from '~server/src/security/rate-limit';
import {
	imageUploadCompleteSchema,
	uploadSessionSchema,
	type ImageUploadCompleteInput,
	type UploadSessionInput,
} from '~server/src/schema/upload';
import { assertDiskSpace } from '~server/src/utils/disk';
import { writeUploadChunk } from '~server/src/upload/chunks';
import { finalizeVideoUpload } from '~server/src/upload/complete';
import { finalizeImageUploads } from '~server/src/upload/images';
import { replaceVideoSource } from '~server/src/upload/replace';
import {
	createUploadSession,
	dropUploadSession,
	expiresAtOf,
	findUploadSession,
	replaceOwnerOf,
	replacePartPath,
	requireUploadSession,
} from '~server/src/upload/session';

/**
 * 上传会话与分片。
 *
 * 会话只在内存、磁盘只留 `.part`：服务重启后旧 `uploadId` 返回 410，前端提示重传
 * （见设计 `05` 5.1 的取舍）。这一批只实现「把字节安全写进临时文件」，落位（complete）
 * 与图片入库在后续批次，所以这里**没有任何 rename 与库写入**。
 *
 * 目标不接受客户端给路径：video 用 `seasonId` / `replaceEpisodeId` 反查季目录、image 用
 * `seriesId` 反查系列的 `.img`，解析后立刻过 `assertWritableDirectory()`（内部目录 + 真实
 * 路径白名单）。这样即使请求被伪造、库被手工改过，也写不进 `.data` / `.trash` 或根目录以外。
 */
@Singleton()
@Controller(ServerRoot.DATA)
export class UploadController {
	/**
	 * 创建会话。
	 *
	 * 限流在建会话之前：每个会话都占内存与一个 `.part`，重复点击没有幂等可言。
	 * 磁盘预检也在之前——空间不够时应当场拒绝，而不是让用户传完 1GB 才发现。
	 */
	@HttpMethod.Post('/upload/sessions')
	@Validate(() => uploadSessionSchema)
	public async create(@Context() ctx: Koa.Context) {
		rateLimiter.consume('uploadSession');
		const input = ctx.request.body as UploadSessionInput;
		// 名称策略与新建目录同一入口：非法字符、保留名、80 字符上限都在这里拦
		const fileName = normalizeEntryName(input.fileName);

		const target =
			input.kind === 'video'
				? input.replaceEpisodeId
					? await resolveReplaceTarget(input.replaceEpisodeId, input.seasonId, input.sourceId)
					: await resolveSeasonTarget(input.seasonId)
				: await resolveImageTarget(input.seriesId);
		if (input.kind === 'video' && input.slotId) {
			// 占位必须在这次会话期间存在：文件名与落位后的标题都从它来，
			// 会话建好后再被删掉，上传完成时就没有目标可绑了
			if (input.replaceEpisodeId) {
				const message = '换源与空集占位不能同时指定';
				throw new ApiError(Status.Failed, message, message);
			}
			const season = await Series.getSeasonById(input.seasonId);
			if (!(await season.findSlot(input.slotId))) {
				const message = '这条空集占位已经不存在，请刷新后重试';
				throw new ApiError(Status.Failed, message, message);
			}
		}
		await assertDiskSpace(target.dir);

		const session = createUploadSession({
			kind: input.kind,
			seriesId: target.seriesId,
			...(input.kind === 'video' ? { seasonId: input.seasonId } : {}),
			...(input.kind === 'video' && input.replaceEpisodeId
				? { replaceEpisodeId: input.replaceEpisodeId, sourceId: input.sourceId ?? 'upload' }
				: {}),
			...(input.kind === 'video' && input.slotId ? { slotId: input.slotId } : {}),
			targetDir: target.dir,
			fileName,
			size: input.size,
			chunkSize: input.kind === 'video' ? UPLOAD_CHUNK_SIZE_VIDEO : UPLOAD_CHUNK_SIZE_IMAGE,
		});

		ctx.log.info(
			{
				event: 'upload.session.created',
				uploadId: session.uploadId,
				kind: session.kind,
				size: session.size,
				chunkSize: session.chunkSize,
				replaceEpisodeId: session.replaceEpisodeId,
				slotId: session.slotId,
			},
			'Upload session created',
		);

		return ctx.Success({
			uploadId: session.uploadId,
			chunkSize: session.chunkSize,
			expiresAt: expiresAtOf(session),
			uploadedBytes: session.received,
		});
	}

	/**
	 * 完成并落位（仅 `kind=video`）。
	 *
	 * 校验顺序见 `validateVideoPart()`：体积 → 扩展名 → 容器签名 → 同名冲突 → rename → 装配。
	 * 带 `replaceEpisodeId` 的会话走换源分支：落位后还要移走旧文件、搬旧行资料、写 id 映射。
	 * 图片走另一条路（`POST /series/:id/images/upload`），因为它要写图集引用而不是登记集。
	 */
	@HttpMethod.Post('/upload/sessions/:uploadId/complete')
	public async complete(@Context() ctx: Koa.Context, @Inject('uploadId') uploadId: string) {
		const session = requireUploadSession(uploadId);
		if (session.kind !== 'video') {
			const message = '这个会话是图片上传：请用图片入库接口完成';
			throw new ApiError(Status.Failed, message, message);
		}
		const result = session.replaceEpisodeId
			? await replaceVideoSource(session, (message) =>
					ctx.log.warn({ event: 'upload.replace.partial', message }, 'Source replacement partially failed'),
				)
			: await finalizeVideoUpload(session);
		ctx.log.info(
			{
				event: result.replace ? 'upload.episode.replaced' : 'upload.episode.created',
				seriesId: session.seriesId,
				seasonId: session.seasonId,
				episodeId: result.episodeId,
				oldEpisodeId: result.replace?.oldEpisodeId,
				size: session.size,
				container: result.container,
				trashed: result.replace?.trashed,
			},
			result.replace ? 'Episode source replaced' : 'Upload episode created',
		);
		return ctx.Success(result);
	}

	/**
	 * 图片入库（`kind=image` 的完成段）。
	 *
	 * 与视频分两条路径的理由：视频要登记**集**（走扫描装配），图片只往图集里追加**引用**。
	 * 单张失败不影响同批其它图片，返回的 `created` 顺序与 `uploadIds` 一致。
	 */
	@HttpMethod.Post('/series/:seriesId/images/upload')
	@Validate(() => imageUploadCompleteSchema)
	public async completeImages(@Context() ctx: Koa.Context, @Inject('seriesId') seriesId: string) {
		const { uploadIds } = ctx.request.body as ImageUploadCompleteInput;
		const result = await finalizeImageUploads(seriesId, uploadIds);
		ctx.log.info(
			{
				event: 'upload.images.finalized',
				seriesId,
				created: result.created.length,
				failed: result.failed.length,
			},
			'Upload images finalized',
		);
		return ctx.Success(result);
	}

	/** 续传前的状态查询：前端按 `uploadedBytes` 决定从第几片继续 */
	@HttpMethod.Get('/upload/sessions/:uploadId')
	public async status(@Context() ctx: Koa.Context, @Inject('uploadId') uploadId: string) {
		const session = requireUploadSession(uploadId);
		return ctx.Success({
			uploadId: session.uploadId,
			kind: session.kind,
			fileName: session.fileName,
			size: session.size,
			chunkSize: session.chunkSize,
			uploadedBytes: session.received,
			expiresAt: expiresAtOf(session),
			replaceEpisodeId: session.replaceEpisodeId ?? null,
		});
	}

	/**
	 * 写一片。
	 *
	 * 请求体是 `application/octet-stream` 的裸字节流，`koa-body` 不解析这种类型，
	 * `ctx.req` 直接就是可读流（`server/test/upload-session.test.ts` 有用例守着）。
	 * 偏移校验、超量回滚与串行化都在 `writeUploadChunk()` 里。
	 */
	@HttpMethod.Put('/upload/sessions/:uploadId/chunks/:index')
	public async chunk(
		@Context() ctx: Koa.Context,
		@Inject('uploadId') uploadId: string,
		@Inject('index') index: string,
	) {
		const result = await writeUploadChunk(uploadId, Number(index), ctx.req);
		return ctx.Success({ received: result.received });
	}

	/**
	 * 放弃上传：删临时文件并丢会话。
	 *
	 * 会话已过期时**按成功处理**：前端点「取消」的意图是「别留着」，而不是查询状态。
	 */
	@HttpMethod.Delete('/upload/sessions/:uploadId')
	public async remove(@Context() ctx: Koa.Context, @Inject('uploadId') uploadId: string) {
		const session = findUploadSession(uploadId);
		if (!session) {
			return ctx.Success({ deleted: true });
		}
		// `.part` 可能已被外部删掉（用户手动清理），force 掉 ENOENT
		await fs.rm(session.partPath, { force: true });
		dropUploadSession(uploadId);
		ctx.log.info({ event: 'upload.session.dropped', uploadId }, 'Upload session dropped');
		return ctx.Success({ deleted: true });
	}
}

interface UploadTarget {
	/** 目标目录（绝对路径，已过 `assertWritableDirectory`） */
	dir: string;
	/** 落位后要用它触发装配，所以创建会话时就记下来 */
	seriesId: string;
}

/**
 * 季目录。
 *
 * `Series.getSeasonById()` 已确认「在白名单内且真实是目录」，这里再过一次
 * `assertWritableDirectory()`：它会按 realpath 判一次（防 `.data` 被伪装成季、
 * 也防季目录被替换成指向根外的链接），库文件被手工改过时也能拦住。
 */
async function resolveSeasonTarget(seasonId: string): Promise<UploadTarget> {
	const season = await Series.getSeasonById(seasonId);
	const directory = season.getDirectory();
	await assertWritableDirectory(directory);
	return { dir: directory, seriesId: await season.getSeries().getSeriesId() };
}

/**
 * 系列的 `.img` 目录。
 *
 * 图片上传落在系列目录下，不存在时建出来（新系列可能在建目录时 `.img` 已存在，
 * 但被用户删过就要能恢复）。`.img` 本身是点目录，这是合法的图片容器，
 * `assertWritableDirectory()` 只拒内部目录，不会误伤它。
 *
 * **先建目录再复核真实路径**：`.img` 可能被换成指向根外的 Junction，只有建完后按
 * realpath 判定才知道最终写到哪。复核失败时目录已经存在（不是我们建的），不删。
 */
async function resolveImageTarget(seriesId: string): Promise<UploadTarget> {
	const series = await Series.getSeriesById(seriesId);
	const directory = path.join(series.getDirectory(), IMAGE_DIR_NAME);
	try {
		await fs.mkdir(directory, { recursive: true });
	} catch (error) {
		const message = `无法创建图片目录：${error instanceof Error ? error.message : String(error)}`;
		throw new ApiError(Status.InternalServerError, message, message);
	}
	await assertWritableDirectory(directory);
	// Windows 下 `.img` 与 `.data` 一样补隐藏属性（跨盘/同步工具会丢，每次建目录都补）
	await ensureHidden(directory);
	return { dir: directory, seriesId: await series.getSeriesId() };
}

/**
 * 换源的目标季。
 *
 * 目录由**集反查的季**决定，不用客户端另给的路径；同时要求 `seasonId` 与反查结果一致，
 * 否则一次伪造请求就能把某集换成另一季里的文件，而季内排序、id 前缀都会对不上。
 *
 * 上一次换源如果进程重启（会话表在内存里丢了），磁盘上会留下 `.replace-<集 id>.part`。
 * 没有活会话时它就是垃圾：不清掉的话新会话的第一片会因「偏移不等于文件大小」被 409 拒掉。
 */
async function resolveReplaceTarget(episodeId: string, seasonId: string, sourceId?: string): Promise<UploadTarget> {
	const episode = await Series.getEpisodeById(episodeId);
	const season = episode.getSeason();
	if ((await season.id) !== seasonId) {
		const message = '这一集不属于目标季，请刷新页面后重试';
		throw new ApiError(Status.Failed, message, message);
	}
	const nextSourceId = sourceId?.trim();
	if (nextSourceId && nextSourceId !== 'upload' && nextSourceId === (await episode.sourceId)) {
		const message = '这一集已经是该片源，不需要重复更换';
		throw new ApiError(Status.Conflict, message, message);
	}
	const directory = season.getDirectory();
	await assertWritableDirectory(directory);
	if (!replaceOwnerOf(episodeId)) {
		await fs.rm(replacePartPath(directory, episodeId), { force: true });
	}
	return { dir: directory, seriesId: await season.getSeries().getSeriesId() };
}
