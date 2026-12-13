import path from 'node:path';
import fs from 'node:fs/promises';
import { isUndefined } from '@wang-yige/utils';
import { Status } from '~shared/http-status';
import { TRASH_DIR_NAME } from '~shared/library-dirs';
import { Common } from '~server/data/common';
import { ApiError } from '~server/src/error';
import { ensureHidden, trashEpisodesDirOf } from './paths';

/** 回收目录里的一个文件 */
export interface TrashFile {
	/** 文件名（带换源时加的时间戳前缀），不是绝对路径 */
	name: string;
	size: number;
	/** ISO 时间：文件被移进回收目录的时刻 */
	modifiedAt: string;
}

/** 一个库根的回收占用 */
export interface TrashRoot {
	root: string;
	files: TrashFile[];
	count: number;
	size: number;
}

/** 所有库根的回收总览 */
export interface TrashView {
	/** 只含有内容的根：空的根列出来只会让设置页变成一屏「0 B」 */
	roots: TrashRoot[];
	count: number;
	size: number;
}

/** 删除结果：删了几个、释放多少字节 */
export interface TrashDeleteResult {
	deleted: number;
	freed: number;
}

/**
 * 回收目录总览。
 *
 * 只读各库根的 `.trash/episodes` 第一层：换源只会把文件放在这一层，
 * 递归统计会让「目录被用户手动塞了子目录」时跟着走进别人的内容。
 * 目录不存在（从未换源过）按 0 处理，不是错误。
 */
export async function listTrash(): Promise<TrashView> {
	const roots = await Common.getDirectories();
	const views = await Promise.all(
		roots.map(async (root) => {
			const files = await readTrashFiles(root);
			return {
				root: path.resolve(root),
				files,
				count: files.length,
				size: files.reduce((total, file) => total + file.size, 0),
			} satisfies TrashRoot;
		}),
	);
	const nonEmpty = views.filter((view) => view.count > 0);
	return {
		roots: nonEmpty,
		count: nonEmpty.reduce((total, view) => total + view.count, 0),
		size: nonEmpty.reduce((total, view) => total + view.size, 0),
	};
}

/**
 * 删除回收目录里的文件。
 *
 * `names` **缺省**（`undefined`）表示清空该根（但保留目录本身与隐藏属性）。
 * 显式传空数组则表示「一个都不删」——两者不能混：调用方的勾选集合被过滤空时会传 `[]`，
 * 按清空处理等于把整个根的旧片源删光，而参数看起来只是「没有选中项」。
 *
 * 只删**第一层的普通文件**：链接与子目录一律跳过——回收目录里出现链接时，
 * `unlink` 链接本身不危险，但「一个链接被当成垃圾删掉」会让用户以为文件还在；
 * 子目录多半是用户自己放进去的东西，不该被「清空回收站」连坐。
 *
 * 路径全部由服务端拼：调用方只能给库根与文件名，给不出任意路径。
 */
export async function deleteTrash(root: string, names?: string[]): Promise<TrashDeleteResult> {
	const configured = await Common.getDirectories();
	const resolved = resolveConfiguredRoot(configured, root);
	const directory = trashEpisodesDirOf(resolved);
	const targets = isUndefined(names) ? await readTrashNames(directory) : names.map(assertTrashName);
	let deleted = 0;
	let freed = 0;
	for (const name of targets) {
		const file = path.join(directory, name);
		const stat = await fs.lstat(file).catch(() => null);
		if (!stat?.isFile()) {
			continue;
		}
		await fs.unlink(file);
		deleted += 1;
		freed += stat.size;
	}
	// 目录还在就保持隐藏：用户删完文件后它仍会留在资源管理器里
	await ensureHidden(path.join(resolved, TRASH_DIR_NAME));
	return { deleted, freed };
}

async function readTrashFiles(root: string): Promise<TrashFile[]> {
	const directory = trashEpisodesDirOf(root);
	// 没换源过就没有这个目录：空回收站不是异常
	const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => null);
	if (!entries) {
		return [];
	}
	// 隐藏规则上线前建的 `.trash` 还没属性：读列表时顺手补一次（幂等，进程内只跑一次）
	await ensureHidden(path.join(path.resolve(root), TRASH_DIR_NAME));
	const files: TrashFile[] = [];
	for (const entry of entries) {
		if (!entry.isFile()) {
			continue;
		}
		const stat = await fs.stat(path.join(directory, entry.name)).catch(() => null);
		if (!stat) {
			continue;
		}
		files.push({ name: entry.name, size: stat.size, modifiedAt: stat.mtime.toISOString() });
	}
	// 新的在前：用户来清理时找的多半是刚换下来的那批
	return files.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt) || a.name.localeCompare(b.name));
}

async function readTrashNames(directory: string): Promise<string[]> {
	const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
	return entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
}

/**
 * 库根必须是已配置的那一个。
 *
 * 用 `path.resolve` 比较而不是 `realpath`：配置写入时已经 resolve，换源落位也按同一份
 * 配置拼路径；这里多一次 realpath 只会让「网络盘暂时不可达」变成 500。
 */
function resolveConfiguredRoot(configured: string[], root: string): string {
	const resolved = path.resolve(root);
	const matched = configured.some((item) => path.resolve(item) === resolved);
	if (!matched) {
		throw new ApiError(Status.Failed, '该目录不是已配置的库根');
	}
	return resolved;
}

/** 只接受纯文件名：带分隔符或 `.` / `..` 的输入直接拒，不给路径穿越留口子 */
function assertTrashName(name: string): string {
	const value = name.trim();
	if (!value || value === '.' || value === '..' || value !== path.basename(value)) {
		throw new ApiError(Status.Failed, `文件名不合法：${name}`);
	}
	return value;
}
