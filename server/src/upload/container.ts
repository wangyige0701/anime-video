import fs from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { fileTypeFromBuffer } from 'file-type';

/**
 * 视频容器嗅探。
 *
 * 上传的「可播放性」检查只做**容器签名**：识别文件类型，不解析编码、不调用 ffprobe。
 * 理由是这一步发生在请求里，一个 4GB 文件跑 ffprobe 要几秒到几十秒，
 * 而用户要的只是「别把改了扩展名的 txt 当成视频塞进库里」。
 *
 * 判定交给 `file-type`（维护中的成熟库，解析各容器的合法头部结构）而不是自己比几个
 * magic bytes：自己写的版本能认出「看起来像 EBML 的四字节」，认不出「是不是真的 Matroska」。
 * 只按需读取文件头部，不会把整个视频读进内存。
 *
 * **不要改回 `fileTypeFromFile()`**：`file-type` v22 的 `fromFile` 用动态 `import("strtok3")`
 * 取 Node 文件 tokenizer，打包后这行不会被内联——生产目录只有 bundle、没有 `node_modules`，
 * 运行时会 `ERR_MODULE_NOT_FOUND`，异常又被本函数吞成 `null`，结果每个合法 MP4 都报
 * 「不是可识别的视频容器」（实测 2026-12 的已安装版本）。这里自己读头部再交给
 * `fileTypeFromBuffer()`，后者只依赖静态打包进来的 `strtok3/core`。
 *
 * 认得的容器严格对齐 `config.yaml` 的 `allowedVideoExtensions`：
 * `.mp4/.m4v/.mov` 都是 ftyp 家族、`.mkv/.webm` 都是 Matroska、`.flv`、`.avi`。
 * 认不出就拒绝——「先落位再发现问题」的代价比一次误拒高得多（库里多出一条永远播不了的集）。
 */

export type VideoContainer = 'mp4' | 'matroska' | 'flv' | 'avi';

/**
 * `file-type` 给出的 MIME → 项目里的容器分组。
 *
 * 只映射白名单内的四组：其它视频类型（MPEG-TS、ASF 等）同样会被 `file-type` 认出来，
 * 但它们不在 `allowedVideoExtensions` 里，落位后播不了，必须当作「认不出」拒绝。
 */
const CONTAINER_BY_MIME: ReadonlyMap<string, VideoContainer> = new Map([
	['video/mp4', 'mp4'],
	['video/x-m4v', 'mp4'],
	['video/quicktime', 'mp4'],
	['video/x-matroska', 'matroska'],
	['video/webm', 'matroska'],
	['video/x-flv', 'flv'],
	['video/vnd.avi', 'avi'],
	['video/x-msvideo', 'avi'],
]);

/**
 * 探测视频容器需要读取的字节数。
 *
 * 与 `file-type` 的 `reasonableDetectionSizeInBytes` 保持一致（4100）：四种允许的容器
 * 的魔数都在文件最前面，读这一段足够，又不会把 GB 级视频读进内存。
 */
const HEADER_BYTES = 4100;

/**
 * 从文件判容器；不认识的返回 `null`。
 *
 * 读取异常（文件不存在、被下载器独占、中途被删）同样返回 `null`：调用方统一按
 * 「这份文件不能用」拒绝。读取失败与内容不认识分开记在注释里，是因为生产上曾出现
 * 「所有合法 MP4 都走到这里」——原因在模块头部，不是文件本身。
 */
export async function detectVideoContainer(target: string): Promise<VideoContainer | null> {
	let handle: FileHandle | undefined;
	try {
		handle = await fs.open(target, 'r');
		const header = Buffer.alloc(HEADER_BYTES);
		const { bytesRead } = await handle.read(header, 0, HEADER_BYTES, 0);
		if (bytesRead < 2) {
			return null;
		}
		const type = await fileTypeFromBuffer(header.subarray(0, bytesRead));
		return type ? (CONTAINER_BY_MIME.get(type.mime) ?? null) : null;
	} catch {
		return null;
	} finally {
		await handle?.close().catch(() => void 0);
	}
}

/** 容器名给人看的形式，错误文案里用 */
export const CONTAINER_LABELS: Record<VideoContainer, string> = {
	mp4: 'MP4',
	matroska: 'Matroska（MKV/WebM）',
	flv: 'FLV',
	avi: 'AVI',
};

/** 允许的容器清单一句话，拼进拒绝文案 */
export const CONTAINER_HINT = '支持 MP4/M4V/MOV、MKV/WebM、FLV、AVI';
