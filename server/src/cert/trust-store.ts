import { execFile } from 'node:child_process';

/**
 * Windows 当前用户根存储操作。
 *
 * 只操作 `-user Root`：安装到当前用户不需要管理员权限，也不会影响机器上的其它账号。
 * 非 Windows 不做自动注册（各发行版的系统信任库差异大），由调用方按不支持处理。
 */
export type TrustStoreResult = { supported: false; reason: string } | { supported: true; ok: boolean; detail: string };

const UNSUPPORTED_REASON = '当前系统不支持自动注册系统证书，请手动导入 ca.crt';

export function isTrustStoreSupported() {
	return process.platform === 'win32';
}

/** 读取当前用户根存储里是否有该指纹的证书（退出码 0 表示命中） */
export async function isCertificateTrusted(thumbprint: string): Promise<TrustStoreResult> {
	if (!isTrustStoreSupported()) {
		return { supported: false, reason: UNSUPPORTED_REASON };
	}
	const result = await runCertutil(['-store', '-user', 'Root', thumbprint]);
	return { supported: true, ok: result.code === 0, detail: result.output };
}

export async function trustCertificate(certificatePath: string): Promise<TrustStoreResult> {
	if (!isTrustStoreSupported()) {
		return { supported: false, reason: UNSUPPORTED_REASON };
	}
	const result = await runCertutil(['-addstore', '-user', 'Root', certificatePath]);
	return { supported: true, ok: result.code === 0, detail: result.output };
}

export async function untrustCertificate(thumbprint: string): Promise<TrustStoreResult> {
	if (!isTrustStoreSupported()) {
		return { supported: false, reason: UNSUPPORTED_REASON };
	}
	const result = await runCertutil(['-delstore', '-user', 'Root', thumbprint]);
	return { supported: true, ok: result.code === 0, detail: result.output };
}

function runCertutil(args: readonly string[]) {
	return new Promise<{ code: number; output: string }>((resolve) => {
		execFile(
			'certutil',
			[...args],
			{ windowsHide: true, encoding: 'buffer', maxBuffer: 1024 * 1024 },
			(error, stdout, stderr) => {
				const raw = Buffer.concat([stdout, stderr]);
				const failure = error as (NodeJS.ErrnoException & { code?: number | string }) | null;
				const code = failure ? (typeof failure.code === 'number' ? failure.code : 1) : 0;
				resolve({ code, output: decode(raw) });
			},
		);
	});
}

/** 中文 Windows 的 certutil 输出是 GBK；解不出来时退回 UTF-8，只为展示失败原因 */
function decode(buffer: Buffer) {
	try {
		return new TextDecoder('gbk').decode(buffer).trim();
	} catch {
		return buffer.toString('utf8').trim();
	}
}
