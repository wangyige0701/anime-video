/**
 * Bangumi 封面下载。
 *
 * 只在用户确认同步时调用（同步确认页的「图片」面板），因此这里的每条限制都是
 * 「先拒绝、再下载」：域名白名单、每跳复检、体积与像素上限、类型嗅探。
 *
 * 文件名由**内容哈希**决定（`<sha256 前 16 位>.<ext>`），不使用远端文件名与扩展名：
 * 远端可以返回任意 `Content-Disposition` / `Content-Type`，而本地 `.img/` 只允许固定的
 * 一组扩展名。哈希命名让同一张图在任意系列、任意次同步下落到同一个名字，
 * 写入前存在同名文件即可直接复用（不再产生多份内容相同的副本）。
 */
import { fileTypeFromBuffer } from 'file-type';
import { imageSize } from 'image-size';
import { Status } from '~shared/http-status';
import { IMAGE_REFERENCE_PREFIX } from '~shared/library-dirs';
import { ApiError } from '~server/src/error';
import { hashImageBuffer } from '~server/src/library/image-hash';
import { readSettings } from '~server/src/settings/store';
import { requestBinary } from '../http';
import { getSubject } from './client';
import { resolveBangumiConfig } from './config';
import type { Series } from '~server/data/series';

const SERVER = __APP_CONFIG__.server;

/** 可下载的尺寸；`grid` 是列表缩略图，只用于预览不入库 */
export const BANGUMI_IMAGE_SIZES = ['large', 'common', 'medium', 'small'] as const;
export type BangumiImageSize = (typeof BANGUMI_IMAGE_SIZES)[number];

export function isBangumiImageSize(value: unknown): value is BangumiImageSize {
	return typeof value === 'string' && (BANGUMI_IMAGE_SIZES as readonly string[]).includes(value);
}

/** 跳转上限：多一次足够覆盖 CDN 的常规重定向，再多就是异常链路 */
const MAX_REDIRECTS = 3;

/** 嗅探结果到扩展名的唯一映射：写入的文件名只能来自这里 */
const EXTENSION_BY_TYPE = { jpg: '.jpg', png: '.png', webp: '.webp', gif: '.gif' } as const;
type ImageType = keyof typeof EXTENSION_BY_TYPE;

/** `file-type` 给出的图片 MIME → 允许的扩展名分组；APNG 仍是合法 PNG，沿用旧行为按 png 接收 */
const IMAGE_TYPE_BY_MIME: Readonly<Record<string, ImageType>> = {
	'image/jpeg': 'jpg',
	'image/png': 'png',
	'image/apng': 'png',
	'image/webp': 'webp',
	'image/gif': 'gif',
};

/**
 * 域名白名单。
 *
 * 必须是 https，且主机名等于 `bgm.tv` 或是它的子域（`lain.bgm.tv`、`api.bgm.tv`）。
 * 重定向的每一跳都要过这一关：首跳合法不代表终点合法。
 */
export function isAllowedImageUrl(value: string) {
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		return false;
	}
	if (url.protocol !== 'https:') {
		return false;
	}
	const host = url.hostname.toLowerCase();
	return host === 'bgm.tv' || host.endsWith('.bgm.tv');
}

/**
 * 内容嗅探，返回允许的图片扩展名分组。
 *
 * 不信任 `Content-Type`：上游把 HTML 错误页标成 `image/jpeg` 的情况真实存在，
 * 而扩展名一旦写错，前端 `<img>` 只会静默裂图。识别交给 `file-type`（与视频容器识别
 * 同一套成熟库），只映射白名单内的 jpg / png / webp / gif，其它类型一律拒绝。
 */
export async function sniffImageType(buffer: Uint8Array): Promise<ImageType | null> {
	try {
		const type = await fileTypeFromBuffer(buffer);
		return type ? (IMAGE_TYPE_BY_MIME[type.mime] ?? null) : null;
	} catch {
		return null;
	}
}

/**
 * 校验一张图片，返回扩展名与尺寸。
 *
 * 一次读两件事：`Content-Type` 给出的类型必须与内容嗅探一致，
 * 图片头给出的宽高必须在像素上限内（防解压炸弹）。
 * `contentType` 传空串表示只做本地校验（复用已存在的文件时用）。
 */
export async function inspectImage(buffer: Uint8Array, contentType: string) {
	const type = await sniffImageType(buffer);
	if (!type) {
		throw new Error('返回内容不是可识别的图片');
	}
	const declared = contentType.split(';')[0]!.trim().toLowerCase();
	const expected = `image/${type === 'jpg' ? 'jpeg' : type}`;
	if (declared && declared !== expected) {
		throw new Error(`类型不一致（声明 ${declared}，实际 ${expected}）`);
	}
	let width = 0;
	let height = 0;
	try {
		({ width, height } = imageSize(buffer));
	} catch {
		throw new Error('无法解析图片尺寸');
	}
	if (!width || !height) {
		throw new Error('无法解析图片尺寸');
	}
	if (width * height > SERVER.imageMaxPixels) {
		throw new Error(`图片像素过多（${width}×${height}）`);
	}
	return { extension: EXTENSION_BY_TYPE[type], width, height };
}

/** 下载一张图片，跟随重定向且每跳复检域名 */
async function fetchImage(url: string, options: { userAgent: string; proxy: string; timeout: number }) {
	let current = url;
	for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
		if (!isAllowedImageUrl(current)) {
			throw new Error('图片地址不在 Bangumi 域名内');
		}
		const response = await requestBinary(current, {
			timeout: options.timeout,
			proxy: options.proxy,
			maxBytes: SERVER.imageMaxDownloadBytes,
			headers: { 'User-Agent': options.userAgent },
		});
		if (response.status >= 300 && response.status < 400) {
			const location = response.headers.location;
			if (!location) {
				throw new Error(`重定向缺少目标（HTTP ${response.status}）`);
			}
			// 相对地址按当前 URL 解析；下一跳统一在循环开头复检
			current = new URL(location, current).toString();
			continue;
		}
		if (response.status !== 200) {
			throw new Error(`下载失败（HTTP ${response.status}）`);
		}
		return { buffer: response.body, contentType: String(response.headers['content-type'] ?? '') };
	}
	throw new Error('重定向次数过多');
}

/** 已存在的同名文件是否可复用：能读出内容且通过类型与尺寸校验 */
async function isReusable(series: Series, reference: string) {
	const data = await series.readImageFile(reference);
	if (!data) {
		return false;
	}
	try {
		await inspectImage(data, '');
		return true;
	} catch {
		return false;
	}
}

export interface ImageDownloadFailure {
	subjectId: number;
	size: BangumiImageSize;
	message: string;
}

export interface ImageDownloadResult {
	created: string[];
	skipped: string[];
	failed: ImageDownloadFailure[];
	/** 条目 + 尺寸 → 最终引用（`created` 与 `skipped` 合起来）；文件名是内容哈希后唯一的映射来源 */
	refs: Array<{ subjectId: number; size: BangumiImageSize; reference: string }>;
}

/**
 * 批量下载条目封面并入库。
 *
 * 串行执行：一次同步最多几十张，并发只会打满用户带宽，失败顺序也会变得不可复现。
 * 单张失败不影响其余，结果按 `created / skipped / failed` 分组。
 */
export async function downloadSubjectImages(
	series: Series,
	subjectIds: number[],
	sizes: BangumiImageSize[],
): Promise<ImageDownloadResult> {
	const settings = await readSettings();
	const config = resolveBangumiConfig(settings.bangumi);
	const result: ImageDownloadResult = { created: [], skipped: [], failed: [], refs: [] };
	const subjects = new Map<number, Awaited<ReturnType<typeof getSubject>>>();

	for (const subjectId of subjectIds) {
		let detail = subjects.get(subjectId);
		if (!detail) {
			detail = await getSubject(subjectId);
			if (!detail) {
				for (const size of sizes) {
					result.failed.push({ subjectId, size, message: `Bangumi 条目 ${subjectId} 不存在` });
				}
				continue;
			}
			subjects.set(subjectId, detail);
		}
		for (const size of sizes) {
			const url = detail.images?.[size];
			if (!url) {
				result.failed.push({ subjectId, size, message: '该条目没有这一尺寸的图片' });
				continue;
			}
			try {
				const { buffer, contentType } = await fetchImage(url, {
					userAgent: config.userAgent,
					proxy: config.proxy,
					timeout: config.timeout,
				});
				const { extension } = await inspectImage(buffer, contentType);
				// 同名 = 同内容：已经入库就不再写第二份，直接复用现有文件
				// 哈希在图片 worker 里算，几十张连续下载不会阻塞主线程的请求处理
				const hash = await hashImageBuffer(buffer);
				const reference = `${IMAGE_REFERENCE_PREFIX}${hash}${extension}`;
				if (await isReusable(series, reference)) {
					result.skipped.push(reference);
					result.refs.push({ subjectId, size, reference });
					continue;
				}
				const written = await series.writeImageFile(`${hash}${extension}`, buffer);
				result.created.push(written);
				result.refs.push({ subjectId, size, reference: written });
			} catch (error) {
				result.failed.push({
					subjectId,
					size,
					message: error instanceof Error ? error.message : String(error),
				});
			}
		}
	}
	return result;
}

/**
 * 下载接口的入参归一化。
 *
 * 上限直接取自设计：条目 ≤ 10（一个合并组最多也就这么多季 × split cour），
 * 尺寸 ≤ 4（`grid` 不在可下载集合里）。
 */
export function normalizeDownloadInput(subjectIds: number[], sizes: string[]) {
	const uniqueIds = [...new Set(subjectIds)];
	if (!uniqueIds.length || uniqueIds.length > 10) {
		throw new ApiError(Status.Failed, '条目数量必须在 1 到 10 之间');
	}
	const uniqueSizes = [...new Set(sizes)].filter(isBangumiImageSize);
	if (!uniqueSizes.length) {
		throw new ApiError(Status.Failed, '请选择至少一个图片尺寸');
	}
	return { subjectIds: uniqueIds, sizes: uniqueSizes };
}
