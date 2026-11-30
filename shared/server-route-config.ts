export enum ServerRoot {
	VIDEO = '/video',
	DATA = '/data',
	IMAGE = '/image',
	/** 配对接口单独一个根：它必须在 token 校验之前可用，不能混在业务路径里 */
	PAIR = '/pair',
}

const SERVER = __APP_CONFIG__.server;
const HLS = __APP_CONFIG__.hls;

/** 回环别名：配置成这些值说明「只敢在本机访问」，内网设备打开页面时必须换主机 */
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]', '0.0.0.0']);

/**
 * 解析浏览器实际应当访问的主机名。
 *
 * `config.yaml` 的 `server.host` 描述的是「在本机怎么访问」，桌面本体用 `localhost`
 * 没问题；但手机、平板是通过局域网地址打开页面的，此时继续用 `localhost` 会指向设备
 * 自己，接口与分片全部连不上。
 *
 * 因此只有配置为回环地址时才改用页面自身的 hostname；显式配置了局域网 IP 或域名时
 * 仍然尊重配置。服务端（没有 `location`）与测试环境原样返回配置值。
 */
export function resolveServerHost(host: string) {
	const hostname = (globalThis as { location?: { hostname?: string } }).location?.hostname;
	if (!hostname || !LOOPBACK_HOSTS.has(host.toLowerCase())) {
		return host;
	}
	return hostname;
}

export const SERVER_URL = `${SERVER.protocol}://${resolveServerHost(SERVER.host)}:${SERVER.port}`;

export function getMasterM3u8Url(videoName: string) {
	return `${SERVER_URL}${ServerRoot.VIDEO}/${encodeURIComponent(videoName)}/${HLS.masterM3u8Name}.m3u8`;
}

export function getMediaM3u8Url(videoName: string) {
	return `${SERVER_URL}${ServerRoot.VIDEO}/${encodeURIComponent(videoName)}/${HLS.mediaM3u8Name}.m3u8`;
}

export function getSubtitleM3u8Url(videoName: string, streamIndex: number) {
	return `${SERVER_URL}${ServerRoot.VIDEO}/${encodeURIComponent(videoName)}/${streamIndex}/${HLS.subtitleM3u8Name}.m3u8`;
}

export function getImageM3u8Url(videoName: string) {
	return `${SERVER_URL}${ServerRoot.VIDEO}/${encodeURIComponent(videoName)}/${HLS.imageM3u8Name}.m3u8`;
}

export function getImageUrl(pathName: string) {
	return `${SERVER_URL}${ServerRoot.IMAGE}/${encodeURIComponent(pathName)}`;
}
