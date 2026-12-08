import { fileTypeFromFile } from 'file-type';

/**
 * 视频容器嗅探。
 *
 * 上传的「可播放性」检查只做**容器签名**：识别文件类型，不解析编码、不调用 ffprobe。
 * 理由是这一步发生在请求里，一个 4GB 文件跑 ffprobe 要几秒到几十秒，
 * 而用户要的只是「别把改了扩展名的 txt 当成视频塞进库里」。
 *
 * 判定交给 `file-type`（维护中的成熟库，解析各容器的合法头部结构）而不是自己比几个
 * magic bytes：自己写的版本能认出「看起来像 EBML 的四字节」，认不出「是不是真的 Matroska」。
 * `fileTypeFromFile()` 只按需读取头部（实测 200MB 文件 1ms），不会把整个视频读进内存。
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
 * 从文件判容器；不认识的返回 `null`。
 *
 * 读取异常（文件不存在、中途被删）同样返回 `null`，交给调用方的错误文案统一处理：
 * 这里不需要区分「不是视频」和「读不到」，两者对用户都是「这份文件不能用」。
 */
export async function detectVideoContainer(target: string): Promise<VideoContainer | null> {
	try {
		const type = await fileTypeFromFile(target);
		return type ? (CONTAINER_BY_MIME.get(type.mime) ?? null) : null;
	} catch {
		return null;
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
