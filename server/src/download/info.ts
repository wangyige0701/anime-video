import { createHash } from 'node:crypto';
import { createReadStream, type Stats } from 'node:fs';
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
 * 目录里两种文件：
 *
 * - `*.apk`：安装包本体，可以没有；`app.apk` 优先，其余按修改时间取最新（见 `resolveApk`）；
 * - `version.json`：`{ "version": "1.2.0", "notes": "..." }`，可以没有，缺失时版本留空。
 */

/** 想钉住某个包时用它；没有就自动取最新的 `.apk` */
const PREFERRED_APK_NAME = 'app.apk';
const VERSION_FILE_NAME = 'version.json';

export interface DownloadInfo {
	/** 安装包是否存在 */
	available: boolean;
	directory: string;
	/** 实际分发的文件名（目录里选中那个包的本名，`本地动画.apk` 就显示这个名字） */
	fileName: string;
	/** 选中包的绝对路径；不存在时为 `null`。仅供服务端开流，不返回给客户端 */
	filePath: string | null;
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
	const base: DownloadInfo = {
		available: false,
		directory,
		fileName: PREFERRED_APK_NAME,
		filePath: null,
		sizeBytes: 0,
		version: null,
		notes: null,
		updatedAt: null,
		sha256: null,
	};

	const metadata = await readVersionFile(directory);
	const apk = await resolveApk(directory);
	if (!apk) {
		return { ...base, ...metadata };
	}

	return {
		...base,
		...metadata,
		available: true,
		fileName: apk.name,
		filePath: apk.file,
		sizeBytes: apk.stat.size,
		updatedAt: apk.stat.mtime.toISOString(),
		sha256: await readChecksum(apk.file, apk.stat.size, apk.stat.mtimeMs),
	};
}

export function openDownloadStream(filePath: string) {
	return createReadStream(filePath);
}

/**
 * 在下载目录里挑一个安装包。
 *
 * 原先固定读 `app.apk`，于是构建出来的 `本地动画.apk` 必须先改名才能分发——忘了改名
 * 就是下载页一直说「尚未提供安装包」，而文件明明躺在目录里。现在目录里任何 `.apk`
 * 都能被认出来：
 *
 * 1. 有 `app.apk` 就用它（想钉住某个包时放这个名）；
 * 2. 否则取**修改时间最新**的那个，刚拷进去的包就是它；时间相同时按名字排，结果稳定。
 *
 * 选择只发生在服务端，URL 里不接受文件名，路径穿越仍然没有入口；非 `.apk` 的文件
 * 一律不分发。
 */
async function resolveApk(directory: string) {
	const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
	const names = entries
		.filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.apk'))
		.map((entry) => entry.name);
	if (!names.length) {
		return null;
	}
	const preferred = names.find((name) => name.toLowerCase() === PREFERRED_APK_NAME);
	if (preferred) {
		const file = path.join(directory, preferred);
		const fileStat = await statOrNull(file);
		return fileStat?.isFile() ? { file, name: preferred, stat: fileStat } : null;
	}
	let newest: { file: string; name: string; stat: Stats } | null = null;
	for (const name of names) {
		const file = path.join(directory, name);
		const fileStat = await statOrNull(file);
		if (!fileStat?.isFile()) {
			continue;
		}
		if (
			!newest ||
			fileStat.mtimeMs > newest.stat.mtimeMs ||
			// 同一时刻写入的包按名字定序，避免每次请求换一个结果
			(fileStat.mtimeMs === newest.stat.mtimeMs && name < newest.name)
		) {
			newest = { file, name, stat: fileStat };
		}
	}
	return newest;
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

/** 仅供测试：清空校验和缓存 */
export function resetDownloadCache() {
	checksumCache = null;
}
