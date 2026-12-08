import fs from 'node:fs/promises';
import path from 'node:path';
import type Koa from 'koa';
import { Context, Controller, HttpMethod, Inject, Singleton } from 'koa-use-decorator-router';
import { ServerRoot } from '~shared/server-route-config';
import { Status } from '~shared/http-status';
import { UPLOAD_CHUNK_SIZE_IMAGE, UPLOAD_CHUNK_SIZE_VIDEO } from '~shared/upload-limits';
import { Series } from '~server/data/series';
import { Validate } from '~server/decorators/validate';
import { ApiError } from '~server/src/error';
import { normalizeEntryName } from '~server/src/library/names';
import { assertUserWritablePath } from '~server/src/library/paths';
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
import {
	createUploadSession,
	dropUploadSession,
	expiresAtOf,
	findUploadSession,
	requireUploadSession,
} from '~server/src/upload/session';

/**
 * 上传会话与分片。
 *
 * 会话只在内存、磁盘只留 `.part`：服务重启后旧 `uploadId` 返回 410，前端提示重传
 * （见设计 `05` 5.1 的取舍）。这一批只实现「把字节安全写进临时文件」，落位（complete）
 * 与图片入库在后续批次，所以这里**没有任何 rename 与库写入**。
 *
 * 目标不接受客户端给路径：video 用 `seasonId` 反查季目录、image 用 `seriesId` 反查
 * 系列的 `.img`，解析后立刻过 `assertUserWritablePath()`。这样即使请求被伪造，
 * 也写不进 `.data`。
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
				? await resolveSeasonTarget(input.seasonId)
				: await resolveImageTarget(input.seriesId);
		await assertDiskSpace(target.dir);

		const session = createUploadSession({
			kind: input.kind,
			seriesId: target.seriesId,
			...(input.kind === 'video' ? { seasonId: input.seasonId } : {}),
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
	 * 校验顺序见 `finalizeVideoUpload()`：体积 → 扩展名 → 容器签名 → 同名冲突 → rename → 装配。
	 * 图片走另一条路（`POST /series/:id/images/upload`），因为它要写图集引用而不是登记集。
	 */
	@HttpMethod.Post('/upload/sessions/:uploadId/complete')
	public async complete(@Context() ctx: Koa.Context, @Inject('uploadId') uploadId: string) {
		const session = requireUploadSession(uploadId);
		if (session.kind !== 'video') {
			const message = '这个会话是图片上传：请用图片入库接口完成';
			throw new ApiError(Status.Failed, message, message);
		}
		const result = await finalizeVideoUpload(session);
		ctx.log.info(
			{
				event: 'upload.episode.created',
				seriesId: session.seriesId,
				seasonId: session.seasonId,
				episodeId: result.episodeId,
				size: session.size,
				container: result.container,
			},
			'Upload episode created',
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
	/** 目标目录（绝对路径，已过 `assertUserWritablePath`） */
	dir: string;
	/** 落位后要用它触发装配，所以创建会话时就记下来 */
	seriesId: string;
}

/**
 * 季目录。
 *
 * `Series.getSeasonById()` 已确认「在白名单内且真实是目录」，再走一次
 * `assertUserWritablePath()` 是防 `.data` 被伪装成季（库文件被手工改过的情况）。
 */
async function resolveSeasonTarget(seasonId: string): Promise<UploadTarget> {
	const season = await Series.getSeasonById(seasonId);
	const directory = season.getDirectory();
	assertUserWritablePath(directory);
	return { dir: directory, seriesId: await season.getSeries().getSeriesId() };
}

/**
 * 系列的 `.img` 目录。
 *
 * 图片上传落在系列目录下，不存在时建出来（新系列可能在建目录时 `.img` 已存在，
 * 但被用户删过就要能恢复）。`.img` 本身是点目录，这是合法的图片容器，
 * `assertUserWritablePath()` 只拒 `.data`，不会误伤它。
 */
async function resolveImageTarget(seriesId: string): Promise<UploadTarget> {
	const series = await Series.getSeriesById(seriesId);
	const directory = path.join(series.getDirectory(), '.img');
	assertUserWritablePath(directory);
	try {
		await fs.mkdir(directory, { recursive: true });
	} catch (error) {
		const message = `无法创建图片目录：${error instanceof Error ? error.message : String(error)}`;
		throw new ApiError(Status.InternalServerError, message, message);
	}
	return { dir: directory, seriesId: await series.getSeriesId() };
}
