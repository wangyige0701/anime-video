import 'reflect-metadata';
import { createHash, randomBytes } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import * as x509 from '@peculiar/x509';

// x509 内部依赖 WebCrypto；用 Node 20+ 的全局实现，类型与证书库一致
x509.cryptoProvider.set(crypto);

/** RSA 2048：兼容性最好，签发一次耗时可接受；不引第三方 openssl */
const ALGORITHM: RsaHashedKeyGenParams = {
	name: 'RSASSA-PKCS1-v1_5',
	modulusLength: 2048,
	publicExponent: new Uint8Array([1, 0, 1]),
	hash: 'SHA-256',
};

const CA_SUBJECT = 'CN=Anime Video Local CA, O=Anime Video';
const SERVER_SUBJECT = 'CN=Anime Video, O=Anime Video';
/** CA 有效期 10 年：换 CA 等于所有设备重新信任，不能频繁做 */
const CA_VALID_DAYS = 3650;
/** 服务器证书 90 天：只影响 TLS 握手，续签对客户端无感 */
const SERVER_VALID_DAYS = 90;
/** 回拨 5 分钟：设备与 PC 时钟有偏差时不至于「证书尚未生效」 */
const CLOCK_SKEW_MS = 5 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface CertificatePair {
	certificate: string;
	privateKey: string;
}

export interface AuthorityBundle extends CertificatePair {
	/** 服务器证书的 SAN，用于状态比对与展示 */
	hosts: string[];
}

/**
 * 需要写进服务器证书 SAN 的主机。
 *
 * 手机按 IP 直连，所以每次签发都收集当次全部网卡地址；IP 变了由 `cert renew` 重签，
 * 客户端只信任 CA，续签不需要重新导入。
 */
export function getLocalHosts() {
	const hosts = new Set(['localhost', '127.0.0.1', '::1']);
	for (const addresses of Object.values(networkInterfaces())) {
		for (const address of addresses ?? []) {
			// IPv4 覆盖局域网访问；internal 的回环已经在上面显式列出
			if (address.family === 'IPv4' && !address.internal) {
				hosts.add(address.address);
			}
		}
	}
	return [...hosts];
}

export function getCertificateValidity() {
	return { caDays: CA_VALID_DAYS, serverDays: SERVER_VALID_DAYS };
}

/** 生成内网 CA（自签，仅用于签发本机服务器证书） */
export async function createAuthority(): Promise<CertificatePair> {
	const keys = (await crypto.subtle.generateKey(ALGORITHM, true, ['sign', 'verify'])) as CryptoKeyPair;
	const now = Date.now();
	const certificate = await x509.X509CertificateGenerator.createSelfSigned({
		name: CA_SUBJECT,
		notBefore: new Date(now - CLOCK_SKEW_MS),
		notAfter: new Date(now + CA_VALID_DAYS * DAY_MS),
		signingAlgorithm: ALGORITHM,
		keys,
		extensions: [
			new x509.BasicConstraintsExtension(true, 0, true),
			new x509.KeyUsagesExtension(x509.KeyUsageFlags.keyCertSign | x509.KeyUsageFlags.cRLSign, true),
			await x509.SubjectKeyIdentifierExtension.create(keys.publicKey),
		],
	});
	return {
		certificate: certificate.toString('pem'),
		privateKey: await exportPrivateKey(keys.privateKey),
	};
}

/** 用既有 CA 签发服务器证书；`hosts` 默认取当前全部本机地址 */
export async function issueServerCertificate(authority: CertificatePair, hosts = getLocalHosts()) {
	const authorityCertificate = new x509.X509Certificate(authority.certificate);
	const authorityKey = await importPrivateKey(authority.privateKey);
	const keys = (await crypto.subtle.generateKey(ALGORITHM, true, ['sign', 'verify'])) as CryptoKeyPair;
	const now = Date.now();
	const certificate = await x509.X509CertificateGenerator.create({
		serialNumber: randomBytes(16).toString('hex'),
		subject: SERVER_SUBJECT,
		issuer: authorityCertificate.subject,
		notBefore: new Date(now - CLOCK_SKEW_MS),
		notAfter: new Date(now + SERVER_VALID_DAYS * DAY_MS),
		signingAlgorithm: ALGORITHM,
		publicKey: keys.publicKey,
		signingKey: authorityKey,
		extensions: [
			new x509.BasicConstraintsExtension(false, void 0, true),
			new x509.KeyUsagesExtension(x509.KeyUsageFlags.digitalSignature | x509.KeyUsageFlags.keyEncipherment, true),
			new x509.ExtendedKeyUsageExtension(['1.3.6.1.5.5.7.3.1'], false),
			new x509.SubjectAlternativeNameExtension(
				hosts.map((host): x509.JsonGeneralName => ({
					type: isIpAddress(host) ? 'ip' : 'dns',
					value: host,
				})),
			),
			await x509.AuthorityKeyIdentifierExtension.create(authorityCertificate),
			await x509.SubjectKeyIdentifierExtension.create(keys.publicKey),
		],
	});
	return {
		certificate: certificate.toString('pem'),
		privateKey: await exportPrivateKey(keys.privateKey),
		hosts,
	};
}

/** 解析 PEM，失败返回 `null`：文件被手工替换或写坏时不应让服务直接崩掉 */
export function parseCertificate(pem: string) {
	try {
		return new x509.X509Certificate(pem);
	} catch {
		return null;
	}
}

/** Windows 证书存储用的指纹：DER 的 SHA-1，大写十六进制 */
export function getThumbprint(certificate: x509.X509Certificate) {
	return createHash('sha1').update(Buffer.from(certificate.rawData)).digest('hex').toUpperCase();
}

export function getSubjectAlternativeNames(certificate: x509.X509Certificate) {
	const extension = certificate.getExtension(x509.SubjectAlternativeNameExtension);
	return (extension?.names.toJSON() ?? []).map((name) => name.value);
}

function isIpAddress(value: string) {
	return /^\d{1,3}(\.\d{1,3}){3}$/.test(value) || value.includes(':');
}

async function exportPrivateKey(key: CryptoKey) {
	const der = await crypto.subtle.exportKey('pkcs8', key);
	return toPem('PRIVATE KEY', new Uint8Array(der));
}

async function importPrivateKey(pem: string) {
	const der = fromPem(pem);
	const key = await crypto.subtle.importKey('pkcs8', der, ALGORITHM, false, ['sign']);
	return key;
}

function toPem(label: string, bytes: Uint8Array) {
	const lines =
		Buffer.from(bytes)
			.toString('base64')
			.match(/.{1,64}/g) ?? [];
	return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----\n`;
}

function fromPem(pem: string) {
	const base64 = pem
		.replace(/-----BEGIN [^-]+-----/, '')
		.replace(/-----END [^-]+-----/, '')
		.replace(/\s+/g, '');
	return Buffer.from(base64, 'base64');
}
