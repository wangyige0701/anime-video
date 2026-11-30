import { networkInterfaces } from 'node:os';
import packageJson from '~server/package.json';
import { getServerCertificateFingerprint } from '~server/src/cert';
import { DISCOVERY_SERVICE, type DiscoveryAnnouncement } from './protocol';

/**
 * 组装发现应答。
 *
 * `host` 不放在应答里：客户端应当使用 UDP 包的来源地址，那才是「这台机器此刻能从哪个
 * 地址连上」的可靠答案；多网卡时猜一个地址反而容易猜错。
 *
 * 指纹在服务启动时读一次并缓存：证书换成新的必须重启服务才生效（HTTPS 服务器也握着
 * 旧证书），所以进程内不会出现「广播说新指纹、握手指纹是旧的」的错位。
 */
export async function buildAnnouncement(options: { pairRequired: boolean }): Promise<DiscoveryAnnouncement> {
	const config = __APP_CONFIG__;
	return {
		service: DISCOVERY_SERVICE,
		name: config.application.executableName,
		version: packageJson.version,
		webPort: config.web.port,
		apiPort: config.server.port,
		https: config.server.protocol === 'https',
		fingerprint: await getServerCertificateFingerprint(),
		pairRequired: options.pairRequired,
	};
}

/** 本机可用于访问的 IPv4 列表，仅用于日志与排障 */
export function getLocalAddresses() {
	const addresses: string[] = [];
	for (const entries of Object.values(networkInterfaces())) {
		for (const entry of entries ?? []) {
			if (entry.family === 'IPv4' && !entry.internal) {
				addresses.push(entry.address);
			}
		}
	}
	return addresses;
}
