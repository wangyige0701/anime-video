import path from 'node:path';
import fs from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { Status } from '~shared/http-status';
import { ApiError } from '~server/src/error';
import { ImageNotFoundError } from '~server/src/error/notFound';

const SERVER = __APP_CONFIG__.server;

/**
 * 库级内部数据目录。
 *
 * 每个允许根目录下的应用数据（库文件、备份、id 映射、迁移报告、锁）都放在这里，
 * 不做成用户配置：一旦可配，就等于给「写哪里」开了一个口子，迁移脚本也会对新版本失配。
 */
export const DATA_DIR_NAME = '.data';
export const LIBRARY_FILE_NAME = 'library.json';
export const BACKUP_DIR_NAME = 'backup';
export const ID_MAP_FILE_NAME = 'idmap.json';
export const MIGRATION_REPORT_NAME = 'migration-report.json';
export const INIT_MARKER_NAME = '.initialized';
export const LOCK_FILE_NAME = 'library.lock';

/**
 * 旧格式库文件名（v1，根目录下的数组）。
 *
 * 只用于启动断言、库状态诊断与一次性迁移脚本；运行时从不读取它的内容。
 */
export const legacyLibraryFileName = SERVER.videoConfigPrefix + SERVER.dataFile;

export function dataDirOf(root: string) {
	return path.join(path.resolve(root), DATA_DIR_NAME);
}

export function libraryFileOf(root: string) {
	return path.join(dataDirOf(root), LIBRARY_FILE_NAME);
}

export function legacyLibraryFileOf(root: string) {
	return path.join(path.resolve(root), legacyLibraryFileName);
}

export function backupDirOf(root: string) {
	return path.join(dataDirOf(root), BACKUP_DIR_NAME);
}

export function idMapFileOf(root: string) {
	return path.join(dataDirOf(root), ID_MAP_FILE_NAME);
}

export function initMarkerOf(root: string) {
	return path.join(dataDirOf(root), INIT_MARKER_NAME);
}

export function lockFileOf(root: string) {
	return path.join(dataDirOf(root), LOCK_FILE_NAME);
}

/**
 * 目标路径是否落在库级内部数据目录里。
 *
 * 按**路径段**判断而不是字符串 `includes`：`D:\media\.data2`、`a.data` 这类名字不能误伤；
 * Windows 路径大小写不敏感，段名统一转小写比较。`path.resolve` 同时消掉 `..` 与重复分隔符。
 */
export function isDataDirPath(target: string): boolean {
	const parts = path.resolve(target).split(path.sep).filter(Boolean);
	return parts.some((part) => part.toLowerCase() === DATA_DIR_NAME);
}

/** 写操作前的统一拒绝：`.data` 是内部数据，任何 HTTP 写入口都不能落进去 */
export function assertUserWritablePath(target: string): void {
	if (isDataDirPath(target)) {
		throw new ApiError(Status.Forbidden, '内部数据目录不可写', '内部数据目录不可写');
	}
}

/** 读操作（图片流）统一走这里：命中 `.data` 按「文件不存在」处理，不泄漏存在性 */
export function assertUserReadablePath(target: string): void {
	if (isDataDirPath(target)) {
		throw new ImageNotFoundError('文件不存在');
	}
}

/**
 * Windows 下把目录设为隐藏（`attrib +h`）。
 *
 * 只防误触，不是安全边界：真正的边界是 HTTP 层按路径段拒绝 `.data`。
 * 失败（NAS 只读挂载、没有 attrib 命令）只返回 false，不让业务失败。
 */
export async function markHidden(target: string): Promise<boolean> {
	if (process.platform !== 'win32') {
		return true;
	}
	return await new Promise<boolean>((resolve) => {
		let settled = false;
		const finish = (result: boolean) => {
			if (settled) {
				return;
			}
			settled = true;
			resolve(result);
		};
		let child: ReturnType<typeof spawn>;
		try {
			child = spawn('attrib', ['+h', target], { windowsHide: true, stdio: 'ignore' });
		} catch {
			return finish(false);
		}
		const timer = setTimeout(() => {
			child.kill();
			finish(false);
		}, 2000);
		child.once('error', () => {
			clearTimeout(timer);
			finish(false);
		});
		child.once('exit', (code) => {
			clearTimeout(timer);
			finish(code === 0);
		});
	});
}

/**
 * 创建 `.data` 并设置隐藏属性。
 *
 * 顺序固定：先建目录、再隐藏；两者都幂等，启动与新建库都可以无条件调用。
 */
export async function ensureDataDir(root: string): Promise<string> {
	const directory = dataDirOf(root);
	await fs.mkdir(directory, { recursive: true });
	await markHidden(directory);
	return directory;
}
