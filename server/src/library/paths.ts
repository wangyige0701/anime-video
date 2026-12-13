import path from 'node:path';
import fs from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { Status } from '~shared/http-status';
import { DATA_DIR_NAME, IMAGE_DIR_NAME, TRASH_DIR_NAME } from '~shared/library-dirs';
import { ApiError } from '~server/src/error';
import { ImageNotFoundError } from '~server/src/error/notFound';
import { normalizeEntryName } from './names';

const SERVER = __APP_CONFIG__.server;

/**
 * 库级内部数据目录。
 *
 * 每个允许根目录下的应用数据（库文件、备份、id 映射、迁移报告、锁）都放在这里，
 * 不做成用户配置：一旦可配，就等于给「写哪里」开了一个口子，迁移脚本也会对新版本失配。
 */
export { DATA_DIR_NAME, TRASH_DIR_NAME };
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

/** 旧片源回收目录：换源时把被替换的文件移到这里，不删除 */
export function trashEpisodesDirOf(root: string) {
	return path.join(path.resolve(root), TRASH_DIR_NAME, 'episodes');
}

/**
 * 建 `.trash/episodes` 并给 `.trash` 补 Windows 隐藏属性。
 *
 * 回收目录是服务端的实现细节：换源下来的旧文件只是「暂存」，不该在资源管理器里
 * 和系列目录并排出现（用户看到一排 `.trash` 只会以为库坏了）。隐藏只防误触，
 * 不是安全边界——HTTP 层按路径段拒绝写入 `.trash`，扫描也跳过它。
 *
 * 幂等：目录已存在时只补属性；属性失败不影响换源本身（`ensureHidden` 返回 false）。
 */
export async function ensureTrashDir(root: string): Promise<string> {
	const directory = trashEpisodesDirOf(root);
	await fs.mkdir(directory, { recursive: true });
	await ensureHidden(path.join(path.resolve(root), TRASH_DIR_NAME));
	return directory;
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

/**
 * 不属于用户内容的内部目录：`.data`（库文件/备份/idmap）与 `.trash`（换源下来的旧文件）。
 *
 * 两者都不参与扫描、不该有 HTTP 读写入口。`.img` 虽然也是点目录，但它是**用户的图片库**，
 * 必须在可读列表里——所以这里只列内部目录，不能写成「所有点目录」。
 */
const INTERNAL_DIR_NAMES = new Set([DATA_DIR_NAME, TRASH_DIR_NAME]);

export function isInternalDirPath(target: string): boolean {
	const parts = path.resolve(target).split(path.sep).filter(Boolean);
	return parts.some((part) => INTERNAL_DIR_NAMES.has(part.toLowerCase()));
}

/** 写操作前的统一拒绝：`.data` / `.trash` 是服务端内部目录，任何 HTTP 写入口都不能落进去 */
export function assertUserWritablePath(target: string): void {
	if (isInternalDirPath(target)) {
		throw new ApiError(Status.Forbidden, '内部目录不可写', '内部目录不可写');
	}
}

/** 读操作（图片流、视频流）统一走这里：命中内部目录按「文件不存在」处理，不泄漏存在性 */
export function assertUserReadablePath(target: string): void {
	if (isInternalDirPath(target)) {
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
 * 已确认过隐藏属性的目录（进程内缓存）。
 *
 * `attrib` 每次都要起一个子进程，图片列表与写入是高频路径；同一目录一个进程内设置一次就够。
 * 进程重启后 `.data` 由启动流程重设、`.img` 在下一次访问时重设。
 */
const hiddenChecked = new Set<string>();

/**
 * 幂等地给目录补上 Windows 隐藏属性（其它平台目录名自带点前缀，直接视为完成）。
 *
 * 只防误触，不是安全边界；失败不抛错，下次访问还会再试。
 */
export async function ensureHidden(target: string): Promise<boolean> {
	if (process.platform !== 'win32') {
		return true;
	}
	const key = path.resolve(target).toLowerCase();
	if (hiddenChecked.has(key)) {
		return true;
	}
	const ok = await markHidden(target);
	if (ok) {
		hiddenChecked.add(key);
	}
	return ok;
}

/**
 * 创建 `.data` 并设置隐藏属性。
 *
 * 顺序固定：先建目录、再隐藏；两者都幂等，启动与新建库都可以无条件调用。
 */
export async function ensureDataDir(root: string): Promise<string> {
	const directory = dataDirOf(root);
	await fs.mkdir(directory, { recursive: true });
	await ensureHidden(directory);
	return directory;
}

/**
 * 创建系列的 `.img` 并补隐藏属性。
 *
 * `.img` 是用户图片库（内容要能在资源管理器里手动整理），但目录本身和 `.data` 一样
 * 属于实现细节：在 Windows 上隐藏可以避免用户误把它当普通子目录拖走或删掉。
 * 调用方仍需自行做 `assertWritableDirectory()` 的边界复核，这里只管建目录与属性。
 */
export async function ensureImageDir(seriesDirectory: string): Promise<string> {
	const directory = path.join(seriesDirectory, IMAGE_DIR_NAME);
	await fs.mkdir(directory, { recursive: true });
	await ensureHidden(directory);
	return directory;
}

function forbidden(message: string): never {
	throw new ApiError(Status.Forbidden, message, message);
}

/**
 * 解析并创建"根目录/子目录"这一级目标（新建系列、新建季共用）。
 *
 * 原则是把"校验"变成"拿不到"：调用方只给**父目录与目录名**，永远不接受绝对路径。
 *
 * 1. 名称走 `normalizeEntryName()`（点开头、分隔符、保留名、结尾点都在那里拒绝）；
 * 2. 父目录必须在允许范围内；
 * 3. 拼接后必须仍在父目录内（不是"根目录内"）；
 * 4. `.data` 不可写；
 * 5. 目标必须不存在（`lstat` 会看见悬空符号链接）；
 * 6. **不递归**创建：递归会顺带创建中间目录，等于允许一次建多层结构；
 * 7. 创建后再用真实路径复核一次，防 TOCTOU（建出来的目录在检查间隙被换成链接）。
 *
 * @param isAllowedDirectory 可注入的授权判断，默认走 `Common.isAllowedDirectory()`；
 *                           异步导入避免 `common.ts` 与本模块形成静态循环依赖
 */
export async function resolveCreateTarget(
	parent: string,
	name: string,
	isAllowedDirectory: (target: string) => Promise<boolean> = defaultIsAllowedDirectory,
): Promise<string> {
	const safeName = normalizeEntryName(name);
	const resolvedParent = path.resolve(parent);
	if (!(await isAllowedDirectory(resolvedParent))) {
		return forbidden('父目录不在允许访问的范围内');
	}
	const target = path.join(resolvedParent, safeName);
	if (path.dirname(target) !== resolvedParent || target === resolvedParent) {
		return forbidden('目录名解析后逃逸出父目录');
	}
	assertUserWritablePath(target);

	try {
		await fs.lstat(target);
		throw new ApiError(Status.Conflict, '目录已存在', '目录已存在');
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
			throw error;
		}
	}

	try {
		// 不传 recursive：父目录必须已存在，避免一次创建多层结构
		await fs.mkdir(target);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
			throw new ApiError(Status.Conflict, '目录已存在', '目录已存在');
		}
		throw error;
	}

	if (!(await isAllowedDirectory(target))) {
		await fs.rmdir(target).catch(() => {});
		throw new ApiError(Status.Forbidden, '目标目录不在允许访问的范围内', '目标目录不在允许访问的范围内');
	}
	return target;
}

async function defaultIsAllowedDirectory(target: string) {
	const { Common } = await import('~server/data/common');
	return await Common.isAllowedDirectory(target);
}

/**
 * 写入类操作的目录复核：必须在允许的根目录内，且不是内部目录。
 *
 * 只做 `assertUserWritablePath()` 是不够的——那只挡 `.data`，一个指向根外的目录链接
 * （库被手工改过、`.img` 被换成 Junction、目录在会话创建后被替换）仍然会让文件落到
 * 配置目录之外。`Common.isAllowedDirectory()` 用 realpath 判定，链接会解析到真实位置，
 * 判断的是「最终写到哪」，而不是「看起来在哪」。
 *
 * 上传链路在两处调用：**创建会话时**（尽早拒绝）与**落位前**（会话可能存活 30 分钟，
 * 中间目录被换掉的情况只能在写之前再判一次）。
 */
export async function assertWritableDirectory(directory: string): Promise<void> {
	assertUserWritablePath(directory);
	if (!(await defaultIsAllowedDirectory(directory))) {
		throw new ApiError(Status.Forbidden, '目标目录不在允许访问的范围内', '目标目录不在允许访问的范围内');
	}
}
