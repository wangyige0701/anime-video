import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { getDataDirectory } from '~server/src/utils/user-data-dir';

/**
 * 安装包分发。
 *
 * 放在**应用数据目录**而不是随包分发的 `www`：APK 的更新频率远高于服务端安装包，
 * 每次重新打包安装程序只为换一个 APK 并不合理；数据目录里的文件可以直接替换，
 * 服务不用重启也能生效（每次请求重新读目录）。
 *
 * 目录里只有两个约定文件：
 *
 * - `app.apk`：安装包本体，可以没有；
 * - `version.json`：`{ "version": "1.2.0", "notes": "..." }`，可以没有，缺失时版本留空。
 */

/** 安装包固定文件名：不做目录扫描，避免同目录里的其它文件被意外分发 */
const APK_FILE_NAME = 'app.apk';
const VERSION_FILE_NAME = 'version.json';

export interface DownloadInfo {
	/** 安装包是否存在 */
	available: boolean;
	directory: string;
	fileName: string;
	sizeBytes: number;
	version: string | null;
	notes: string | null;
	updatedAt: string | null;
	/** APK 的 SHA-256，供客户端校验；文件不存在时为 `null` */
	sha256: string | null;
}

interface VersionFile {
	version?: unknown;
	notes?: unknown;
}

let checksumCache: { file: string; size: number; mtimeMs: number; sha256: string } | null = null;

export function getDownloadDirectory() {
	const configured = __APP_CONFIG__.web.downloadDir?.trim() || 'download';
	return path.resolve(getDataDirectory(), configured);
}

export async function readDownloadInfo(): Promise<DownloadInfo> {
	const directory = getDownloadDirectory();
	const file = path.join(directory, APK_FILE_NAME);
	const base: DownloadInfo = {
		available: false,
		directory,
		fileName: APK_FILE_NAME,
		sizeBytes: 0,
		version: null,
		notes: null,
		updatedAt: null,
		sha256: null,
	};

	const metadata = await readVersionFile(directory);
	const [fileStat] = await Promise.all([statOrNull(file)]);
	if (!fileStat || !fileStat.isFile()) {
		return { ...base, ...metadata };
	}

	return {
		...base,
		...metadata,
		available: true,
		sizeBytes: fileStat.size,
		updatedAt: fileStat.mtime.toISOString(),
		sha256: await readChecksum(file, fileStat.size, fileStat.mtimeMs),
	};
}

export function openDownloadStream(filePath: string) {
	return createReadStream(filePath);
}

/** 只允许分发目录里约定的那一个文件，杜绝把任意路径拼进来 */
export function getApkPath() {
	return path.join(getDownloadDirectory(), APK_FILE_NAME);
}

async function readVersionFile(directory: string) {
	const raw = await readFile(path.join(directory, VERSION_FILE_NAME), 'utf8').catch(() => null);
	if (!raw) {
		return { version: null, notes: null } satisfies Pick<DownloadInfo, 'version' | 'notes'>;
	}
	try {
		const parsed = JSON.parse(raw) as VersionFile;
		return {
			version: typeof parsed.version === 'string' ? parsed.version.trim() || null : null,
			notes: typeof parsed.notes === 'string' ? parsed.notes.trim() || null : null,
		};
	} catch {
		// 版本文件写坏不影响分发，只是少一条版本信息
		return { version: null, notes: null } satisfies Pick<DownloadInfo, 'version' | 'notes'>;
	}
}

/** 校验和按「路径 + 大小 + 修改时间」缓存：几十 MB 的包不能每次打开下载页都重算 */
async function readChecksum(file: string, size: number, mtimeMs: number) {
	if (
		checksumCache &&
		checksumCache.file === file &&
		checksumCache.size === size &&
		checksumCache.mtimeMs === mtimeMs
	) {
		return checksumCache.sha256;
	}
	const hash = createHash('sha256');
	await new Promise<void>((resolve, reject) => {
		const stream = createReadStream(file);
		stream.on('data', (chunk) => hash.update(chunk));
		stream.once('end', () => resolve());
		stream.once('error', reject);
	});
	const sha256 = hash.digest('hex');
	checksumCache = { file, size, mtimeMs, sha256 };
	return sha256;
}

async function statOrNull(file: string) {
	try {
		return await stat(file);
	} catch {
		return null;
	}
}

/** 目录里有多少个 APK，仅用于日志排查 */
export async function listApkFiles() {
	const entries = await readdir(getDownloadDirectory()).catch(() => [] as string[]);
	return entries.filter((entry) => entry.toLowerCase().endsWith('.apk'));
}

/** 仅供测试：清空校验和缓存 */
export function resetDownloadCache() {
	checksumCache = null;
}
