/**
 * 局域网发现协议。
 *
 * 探测包是固定字符串：壳端不用引 JSON 库，服务端也不用为一个字符串做反序列化。
 * 应答是单行 JSON——里面只有「怎么连上」，没有任何凭据，被同网段看到也不构成泄露；
 * 真正的身份校验靠 TLS 握手时比对证书指纹。
 */

import { DISCOVERY_PROBE } from '~shared/pairing';

/** 应答里的固定标识，壳据此确认对面不是别的服务 */
export const DISCOVERY_SERVICE = 'anime-video';

export interface DiscoveryAnnouncement {
	service: typeof DISCOVERY_SERVICE;
	/** 展示名，来自配置的 `application.executableName` */
	name: string;
	version: string;
	webPort: number;
	apiPort: number;
	https: boolean;
	/** 服务器证书的 SHA-256（冒号分隔大写），已知时为字符串，未签发证书时为 `null` */
	fingerprint: string | null;
	/** 是否需要配对后才能访问；`false` 表示已关闭配对校验 */
	pairRequired: boolean;
}

/** 探测包校验：去掉首尾空白与换行后完全匹配才算，避免任意 UDP 流量触发应答 */
export function isDiscoveryProbe(data: Buffer) {
	return data.toString('utf8').trim() === DISCOVERY_PROBE;
}

export function encodeAnnouncement(announcement: DiscoveryAnnouncement) {
	return Buffer.from(JSON.stringify(announcement), 'utf8');
}
