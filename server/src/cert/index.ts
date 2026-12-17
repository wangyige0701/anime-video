import { createHash } from 'node:crypto';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { getServerRoot } from '~server/cli/manager/paths';
import {
	createAuthority,
	getCertificateValidity,
	getLocalHosts,
	getSubjectAlternativeNames,
	getThumbprint,
	issueServerCertificate,
	parseCertificate,
	type CertificatePair,
} from './authority';
import { getCertificateDirectory, getCertificateFiles } from './paths';
import { restrictFileToOwner } from '~server/src/utils/private-file';
import {
	isCertificateTrusted,
	isTrustStoreSupported,
	trustCertificate,
	untrustCertificate,
	type TrustStoreResult,
} from './trust-store';

/** 剩余有效期不足该天数时提示重签；只影响提示，不影响已签发的证书可用性 */
const RENEW_THRESHOLD_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

export class CertificateError extends Error {
	readonly code = 'CERT_UNAVAILABLE';

	constructor(message: string) {
		super(message);
		this.name = 'CertificateError';
	}
}

export interface CertificateEntry {
	path: string;
	exists: boolean;
	thumbprint: string | null;
	subject: string | null;
	notAfter: string | null;
	remainingDays: number | null;
	/** 仅服务器证书有值：写入 SAN 的主机列表 */
	hosts: string[] | null;
	/** 仅 CA 有值：是否已注册到当前用户根存储 */
	trusted: boolean | null;
}

export interface CertificateStatus {
	directory: string;
	ca: CertificateEntry;
	server: CertificateEntry;
	/** 四个文件齐全且可解析，HTTPS 能启动 */
	ready: boolean;
	/** 地址变化或临期，建议执行 `cert renew` */
	needsRenew: boolean;
	problems: string[];
	validity: { caDays: number; serverDays: number };
	trustStoreSupported: boolean;
}

export interface ServerCredentials {
	key: string;
	cert: string;
}

/**
 * 读取当前证书状态。
 *
 * 只读文件与证书本身，不写任何标记位：用户手动删掉 ca.crt 或从存储里移除后，
 * 状态必须立刻反映现实，而不是相信上一次留下的记录。
 *
 * @param options.skipTrustCheck 启动前只需判断文件是否齐全可解析时传 true，跳过
 *                               `certutil` 子进程查询系统根存储（证书可用性不受影响）
 */
export async function readCertificateStatus(options: { skipTrustCheck?: boolean } = {}): Promise<CertificateStatus> {
	const files = getCertificateFiles();
	const problems: string[] = [];
	const [caPem, caKeyPem, serverPem, serverKeyPem] = await Promise.all([
		readText(files.caCertificate),
		readText(files.caPrivateKey),
		readText(files.serverCertificate),
		readText(files.serverPrivateKey),
	]);

	const caCertificate = caPem ? parseCertificate(caPem) : null;
	const serverCertificate = serverPem ? parseCertificate(serverPem) : null;
	const trustSupported = isTrustStoreSupported();
	const caThumbprint = caCertificate ? getThumbprint(caCertificate) : null;

	let trusted: boolean | null = null;
	if (!options.skipTrustCheck && caThumbprint && trustSupported) {
		const result = await isCertificateTrusted(caThumbprint);
		trusted = result.supported ? result.ok : null;
	}

	if (!caPem || !caKeyPem) {
		problems.push('CA 证书或私钥缺失，执行 `cert create` 生成');
	} else if (!caCertificate) {
		problems.push(`${files.caCertificate} 无法解析，建议用 \`cert create --new-ca\` 重建`);
	}
	if (!serverPem || !serverKeyPem) {
		problems.push('服务器证书或私钥缺失，执行 `cert create` 生成');
	} else if (!serverCertificate) {
		problems.push(`${files.serverCertificate} 无法解析，建议用 \`cert create --force\` 重签`);
	}

	const hosts = serverCertificate ? getSubjectAlternativeNames(serverCertificate) : null;
	const expectedHosts = getLocalHosts();
	const missingHosts = hosts ? expectedHosts.filter((host) => !hosts.includes(host)) : [];
	const remainingDays = serverCertificate ? daysUntil(serverCertificate.notAfter) : null;

	if (missingHosts.length > 0) {
		problems.push(`服务器证书未包含当前地址 ${missingHosts.join('、')}，需要 \`cert renew\``);
	}
	if (remainingDays !== null && remainingDays < RENEW_THRESHOLD_DAYS) {
		problems.push(`服务器证书剩余 ${Math.max(remainingDays, 0)} 天，建议 \`cert renew\``);
	}
	if (trusted === false) {
		problems.push('CA 未注册到系统根存储，浏览器会提示证书不受信任，执行 `cert install`');
	}
	if (trusted === null && !trustSupported) {
		problems.push('当前系统不支持自动注册证书，需要手动导入 ca.crt');
	}

	return {
		directory: getCertificateDirectory(),
		ca: {
			path: files.caCertificate,
			exists: Boolean(caPem),
			thumbprint: caThumbprint,
			subject: caCertificate?.subject ?? null,
			notAfter: caCertificate?.notAfter.toISOString() ?? null,
			remainingDays: caCertificate ? daysUntil(caCertificate.notAfter) : null,
			hosts: null,
			trusted,
		},
		server: {
			path: files.serverCertificate,
			exists: Boolean(serverPem),
			thumbprint: serverCertificate ? getThumbprint(serverCertificate) : null,
			subject: serverCertificate?.subject ?? null,
			notAfter: serverCertificate?.notAfter.toISOString() ?? null,
			remainingDays,
			hosts,
			trusted: null,
		},
		ready: Boolean(caCertificate && caKeyPem && serverCertificate && serverKeyPem),
		needsRenew: missingHosts.length > 0 || (remainingDays !== null && remainingDays < RENEW_THRESHOLD_DAYS),
		problems,
		validity: getCertificateValidity(),
		trustStoreSupported: trustSupported,
	};
}

/**
 * 签发证书。
 *
 * 默认「缺什么补什么」；文件齐全时直接报错，避免误操作把已经在手机上信任过的
 * 那一套换掉。要换的两种明确入口：`force` 只重签服务器证书（CA 不变，客户端无感），
 * `newCa` 连 CA 一起重建（手机需要重新导入）。
 */
export async function createCertificates(options: { force?: boolean; newCa?: boolean } = {}) {
	const files = getCertificateFiles();
	const existingAuthority = await readPair(files.caCertificate, files.caPrivateKey);
	const existingServer = await readPair(files.serverCertificate, files.serverPrivateKey);

	const rebuildAuthority = options.newCa === true || !existingAuthority;
	const rebuildServer = rebuildAuthority || options.force === true || !existingServer;
	if (!rebuildAuthority && !rebuildServer) {
		throw new CertificateError(
			'证书已存在。重签服务器证书请使用 `cert create --force`，重建 CA 请使用 `cert create --new-ca`',
		);
	}

	const authority = rebuildAuthority ? await createAuthority() : existingAuthority!;
	const server = rebuildServer ? await issueServerCertificate(authority) : existingServer!;

	await mkdir(getCertificateDirectory(), { recursive: true });
	if (rebuildAuthority) {
		await writeSecret(files.caCertificate, authority.certificate, 0o644);
		await writeSecret(files.caPrivateKey, authority.privateKey, 0o600);
	}
	if (rebuildServer) {
		await writeSecret(files.serverCertificate, server.certificate, 0o644);
		await writeSecret(files.serverPrivateKey, server.privateKey, 0o600);
	}
	// 本次没重建的那一份也补一次：老版本创建的私钥是继承 ACL，同机其它账户可读
	await restrictCertificateKeys();

	return {
		createdAuthority: rebuildAuthority,
		// 区分「首次创建」与「覆盖已存在的那套」：只有后者需要提示客户端重新导入
		replacedAuthority: rebuildAuthority && Boolean(existingAuthority),
		createdServer: rebuildServer,
		replacedServer: rebuildServer && Boolean(existingServer),
		status: await readCertificateStatus(),
	};
}

/**
 * 服务器证书的 SHA-256 指纹（冒号分隔大写）。
 *
 * 与 Windows 证书存储用的 SHA-1 指纹是两件事：这里的值只用于客户端做 TLS 身份固定，
 * 发现广播里带的就是它。证书还没签发时返回 `null`，调用方按「无法校验」处理。
 */
export async function getServerCertificateFingerprint() {
	const pem = await readText(getCertificateFiles().serverCertificate);
	const certificate = pem ? parseCertificate(pem) : null;
	if (!certificate) {
		return null;
	}
	const digest = createHash('sha256').update(Buffer.from(certificate.rawData)).digest('hex').toUpperCase();
	return digest.match(/.{2}/g)?.join(':') ?? digest;
}

/** 供 HTTPS 服务读取；缺失时抛出带操作指引的错误，而不是让服务带着空证书启动 */
export async function loadServerCredentials(): Promise<ServerCredentials> {
	const files = getCertificateFiles();
	const [key, cert] = await Promise.all([readText(files.serverPrivateKey), readText(files.serverCertificate)]);
	if (!key || !cert) {
		throw new CertificateError(
			[
				`HTTPS 证书缺失（${getCertificateDirectory()}）`,
				'请先签发证书，并把 CA 注册到当前用户根存储：',
				...describeCertificateCommands().map((command) => `  ${command}`),
				'或把 server.protocol / web.protocol 改为 http 以关闭 TLS。',
			].join('\n'),
		);
	}
	return { key, cert };
}

/**
 * 给用户照抄的命令。
 *
 * 安装版没有 pnpm、也没有源码目录，提示里给 `pnpm server cli cert create` 是抄不过去的：
 * 装好的机器上只有 `runtime\node.exe` 与 `server\cli.js`。这里按运行身份给出能直接粘贴的写法。
 */
function describeCertificateCommands() {
	if (process.env.ANIME_VIDEO_DESKTOP === '1') {
		const root = path.resolve(getServerRoot(), '..');
		const prefix = `"${path.join(root, 'runtime', 'node.exe')}" "${path.join(root, 'server', 'cli.js')}"`;
		return [`${prefix} cert create`, `${prefix} cert install`];
	}
	return ['pnpm server cli cert create', 'pnpm server cli cert install'];
}

/** 把 CA 注册到当前用户根存储；已注册时 `certutil` 覆盖写入，结果幂等 */
export async function installCa(): Promise<TrustStoreResult> {
	const status = await readCertificateStatus();
	if (!status.ca.exists) {
		throw new CertificateError('CA 证书不存在，先执行 `cert create`');
	}
	return trustCertificate(status.ca.path);
}

export async function removeCa(): Promise<TrustStoreResult> {
	const status = await readCertificateStatus();
	if (!status.ca.thumbprint) {
		throw new CertificateError('CA 证书不存在或无法解析');
	}
	return untrustCertificate(status.ca.thumbprint);
}

async function readPair(certificatePath: string, privateKeyPath: string): Promise<CertificatePair | null> {
	const [certificate, privateKey] = await Promise.all([readText(certificatePath), readText(privateKeyPath)]);
	if (!certificate || !privateKey) {
		return null;
	}
	return { certificate, privateKey };
}

async function readText(filePath: string) {
	try {
		return await readFile(filePath, 'utf8');
	} catch {
		return null;
	}
}

async function writeSecret(filePath: string, content: string, mode: number) {
	await writeFile(filePath, content, { encoding: 'utf8', mode });
	// Windows 上 chmod 只影响只读位，保持调用以便 Linux/macOS 收紧私钥权限
	await chmod(filePath, mode).catch(() => void 0);
	// 私钥（0600）在 Windows 上还要收紧 ACL：继承来的权限会让同机其它账户读到 CA 私钥
	if (mode === 0o600) {
		await restrictFileToOwner(filePath);
	}
}

/**
 * 给已有的私钥补一次权限收紧。
 *
 * 本次之前的版本创建的 `*.key` 是默认（继承）ACL：同机其它账户能读走 CA 私钥，
 * 进而对本机 HTTPS 做中间人。签发路径已经在 `writeSecret()` 里收紧，这里管「文件早就
 * 存在、这次并没有重签」的情况——启动与 `cert create` 都调一次，失败只当没做成。
 */
export async function restrictCertificateKeys(): Promise<void> {
	const files = getCertificateFiles();
	// 两个私钥互相独立：并行收紧，少等一次 icacls 子进程
	await Promise.all([files.caPrivateKey, files.serverPrivateKey].map((filePath) => restrictFileToOwner(filePath)));
}

function daysUntil(date: Date) {
	return Math.floor((date.getTime() - Date.now()) / DAY_MS);
}
