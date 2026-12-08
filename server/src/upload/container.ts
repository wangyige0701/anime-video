/**
 * 视频容器嗅探。
 *
 * 上传的「可播放性」检查只做**容器签名**：读文件头几字节判容器，不解析编码、
 * 不调用 ffprobe。理由是这一步发生在请求里，一个 4GB 文件跑 ffprobe 要几秒到几十秒，
 * 而用户要的只是「别把改了扩展名的 txt 当成视频塞进库里」。
 *
 * 认得的容器严格对齐 `config.yaml` 的 `allowedVideoExtensions`：
 * `.mp4/.m4v/.mov` 都是 ftyp、`.mkv/.webm` 都是 EBML、`.flv`、`.avi`。
 * 认不出就拒绝——「先落位再发现问题」的代价比一次误拒高得多（库里多出一条永远播不了的集）。
 */

export type VideoContainer = 'mp4' | 'matroska' | 'flv' | 'avi';

/** `ftyp` 在偏移 4，`RIFF....AVI ` 要读到偏移 12，取 16 字节刚好覆盖所有判据 */
const HEADER_BYTES = 16;

/**
 * 从文件头判容器；不认识的返回 `null`。
 *
 * 纯函数，方便单测直接喂字节：不要在这里读文件，I/O 与判定分开才能把边界写全。
 */
export function detectVideoContainer(header: Buffer): VideoContainer | null {
	if (header.length < HEADER_BYTES) {
		return null;
	}
	// MP4 家族：box 长度（4 字节）+ 'ftyp'（含 .m4v / .mov）
	if (header.toString('latin1', 4, 8) === 'ftyp') {
		return 'mp4';
	}
	// Matroska 的 EBML 头，14 42 86 81 之后才是 doctype（mkv / webm）
	if (header[0] === 0x1a && header[1] === 0x45 && header[2] === 0xdf && header[3] === 0xa3) {
		return 'matroska';
	}
	if (header.toString('latin1', 0, 3) === 'FLV') {
		return 'flv';
	}
	// RIFF + 4 字节长度 + 'AVI '：长度是变长的，只能按固定偏移比
	if (header.toString('latin1', 0, 4) === 'RIFF' && header.toString('latin1', 8, 12) === 'AVI ') {
		return 'avi';
	}
	return null;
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
