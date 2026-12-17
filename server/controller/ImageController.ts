import Koa from 'koa';
import { Context, Controller, HttpMethod, Inject, ResponseHeader, Singleton } from 'koa-use-decorator-router';
import path from 'node:path';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import { ServerRoot } from '~shared/server-route-config';
import { ImageNotFoundError } from '~server/src/error/notFound';
import { assertUserReadablePath } from '~server/src/library/paths';
import { Series } from '~server/data/series';

const SERVER = __APP_CONFIG__.server;

@Singleton()
@Controller(ServerRoot.IMAGE)
@ResponseHeader('Cache-Control', 'public, max-age=86400')
// 图片一律按扩展名映射出的 MIME 返回：`nosniff` 让浏览器不要改猜类型，
// 用户手工塞进 `.img` 的 HTML/脚本不会被当成页面执行
@ResponseHeader('X-Content-Type-Options', 'nosniff')
export class ImageController {
	@HttpMethod.Get('/:path')
	public async getImage(@Context() ctx: Koa.Context, @Inject('path', checkDirectory) imageFile: ImageFile) {
		const extension = path.extname(imageFile.path).toLowerCase();

		// 由 Koa 的 mime 映射生成标准 MIME，例如 .jpg 会得到 image/jpeg。
		ctx.type = extension;
		ctx.set('Content-Length', imageFile.size.toString());

		// 文件内容不再整体驻留内存，大图和并发请求会按流的背压逐段发送。
		return createReadStream(imageFile.path);
	}
}

/** `checkDirectory` 一次调用返回的文件信息，避免 `getImage()` 再对同一路径 `stat` */
interface ImageFile {
	path: string;
	size: number;
}

async function checkDirectory(pathName: string): Promise<ImageFile> {
	let decodedPath: string;
	try {
		decodedPath = decodeURIComponent(pathName);
	} catch {
		throw new ImageNotFoundError('文件路径编码无效');
	}
	const imagePath = path.resolve(decodedPath);
	// `.data` 是库级内部数据（库文件、备份、idmap）：按路径段直接当「不存在」处理，
	// 不依赖 `isAllowedDirectory` 的实现细节，读入口也有一道自己的边界。
	assertUserReadablePath(imagePath);
	const extension = path.extname(imagePath).toLowerCase();
	if (!(await Series.isAllowedDirectory(imagePath))) {
		throw new ImageNotFoundError('文件目录不允许访问', imagePath);
	}
	if (!SERVER.allowedImageExtensions.includes(extension)) {
		throw new ImageNotFoundError('文件扩展名无效', imagePath);
	}
	try {
		const stats = await fs.stat(imagePath);
		if (!stats.isFile()) {
			throw new ImageNotFoundError('文件不存在', imagePath);
		}
		return { path: imagePath, size: stats.size };
	} catch (error) {
		throw new ImageNotFoundError('文件不存在', imagePath);
	}
}
