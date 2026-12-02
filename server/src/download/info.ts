import { createHash } from 'node:crypto';
import { createReadStream, type Stats } from 'node:fs';
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { getServerRoot } from '~server/cli/manager/paths';
import { getDataDirectory } from '~server/src/utils/user-data-dir';

/**
 * 安装包分发。
 *
 * 候选目录有两个，按顺序找，第一个有包的胜出：
 *
 * 1. **应用数据目录**的 `download/`：日常换包放这里，不用重新打包安装程序，服务也不用重启；
 * 2. **服务端根目录**的 `download/`：随安装包分发（`{app}/server/download`），装完即可下载，
 *    由 `build-android.mjs` 在打包时放进去。
 *
 * 之所以保留数据目录优先：APK 的更新频率远高于桌面安装包，把新包扔进数据目录就能立刻生效；
 * 而随包目录保证「刚装好的机器」下载页不是空的。两处都为空时下载页显示「尚未提供安装包」。
 *
 * 目录里两种文件：
 *
 * - `*.apk`：安装包本体，可以没有；`app.apk` 优先，其余按修改时间取最新（见 `resolveApk`）；
 * - `version.json`：`{ "version": "1.2.0", "notes": "..." }`，可以没有，缺失时版本留空。
 */

/** 想钉住某个包时用它；没有就自动取最新的 `.apk` */
const PREFERRED_APK_NAME = 'app.apk';
const VERSION_FILE_NAME = 'version.json';
const EMPTY_METADATA = { version: null, notes: null };

export interface DownloadInfo {
	/** 安装包是否存在 */
	available: boolean;
	/** 数据目录里的下载目录（用户换包的位置） */
	directory: string;
	/** 实际选中的那个包所在的目录；不存在时为 `null`。用于排查「为什么下载的是旧包」 */
	sourceDirectory: string | null;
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

/**
 * 安装包候选目录，按优先级排列。
 *
 * 开发态这两个路径相同（数据目录就是服务端根目录），`Set` 去重后只剩一个，
 * 不会出现「同一个目录被扫两遍」的多余 stat。
 */
export function getDownloadDirectories() {
	const configured = __APP_CONFIG__.web.downloadDir?.trim() || 'download';
	return [...new Set([path.resolve(getDataDirectory(), configured), path.resolve(getServerRoot(), configured)])];
}

/** 用户换包的位置（候选列表里的第一个） */
export function getDownloadDirectory() {
	return getDownloadDirectories()[0];
}

export async function readDownloadInfo(): Promise<DownloadInfo> {
	const directories = getDownloadDirectories();
	const base: DownloadInfo = {
		available: false,
		directory: directories[0],
		sourceDirectory: null,
		fileName: PREFERRED_APK_NAME,
		filePath: null,
		sizeBytes: 0,
		version: null,
		notes: null,
		updatedAt: null,
		sha256: null,
	};

	const apk = await findApk(directories);
	if (!apk) {
		// 没有包时仍然展示版本信息，安装包准备好之前页面不至于是完全空白的
		return { ...base, ...((await findVersionMetadata(directories)) ?? EMPTY_METADATA) };
	}

	return {
		...base,
		// 版本只从**包所在的目录**读：数据目录里丢了个裸包，却拿随包目录的 version.json 去配它，
		// 页面上就会显示一个和文件对不上的版本号
		...((await readVersionFile(path.dirname(apk.file))) ?? EMPTY_METADATA),
		available: true,
		sourceDirectory: path.dirname(apk.file),
		fileName: apk.name,
		filePath: apk.file,
		sizeBytes: apk.stat.size,
		updatedAt: apk.stat.mtime.toISOString(),
		sha256: await readChecksum(apk.file, apk.stat.size, apk.stat.mtimeMs),
	};
}

/** 按优先级找第一个有安装包的目录 */
async function findApk(directories: string[]) {
	for (const directory of directories) {
		const apk = await resolveApk(directory);
		if (apk) {
			return apk;
		}
	}
	return null;
}

/** 没有安装包时，找第一个能读到 `version.json` 的目录 */
async function findVersionMetadata(directories: string[]) {
	for (const directory of directories) {
		const metadata = await readVersionFile(directory);
		if (metadata) {
			return metadata;
		}
	}
	return null;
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

/** 读不到或写坏时返回 `null`，让调用方继续看下一个候选目录 */
async function readVersionFile(directory: string) {
	const raw = await readFile(path.join(directory, VERSION_FILE_NAME), 'utf8').catch(() => null);
	if (!raw) {
		return null;
	}
	try {
		const parsed = JSON.parse(raw) as VersionFile;
		return {
			version: typeof parsed.version === 'string' ? parsed.version.trim() || null : null,
			notes: typeof parsed.notes === 'string' ? parsed.notes.trim() || null : null,
		};
	} catch {
		// 版本文件写坏不影响分发，只是少一条版本信息
		return null;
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
