/**
 * 磁盘剩余空间检查。
 *
 * 写入类操作（新建目录、图片下载、上传分片）在开始之前先看一眼目标所在分区的可用空间：
 * 空间耗尽时半途而废，比直接拒绝更难受——目录建了、图下一半、分片传了 90%。
 *
 * 阈值来自配置 `server.diskFreeMinBytes`，是可运营的保守值（默认 2GiB），不是精确配额：
 * 这里回答的是「还值得开始吗」，不负责预留。
 */
import fs from 'node:fs/promises';
import { Status } from '~shared/http-status';
import { ApiError } from '~server/src/error';

const SERVER = __APP_CONFIG__.server;

/** `fs.statfs` 的签名，测试注入用 */
export type StatfsLike = (target: string) => Promise<{ bsize: number; bavail: number }>;

const defaultStatfs: StatfsLike = (target) => fs.statfs(target);

/** 把字节数写成可读单位：2.0 GiB / 512 MiB */
export function formatBytes(bytes: number) {
	const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
	let value = bytes;
	let index = 0;
	while (value >= 1024 && index < units.length - 1) {
		value /= 1024;
		index++;
	}
	return `${index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

/**
 * 读取目标所在分区的可用空间。
 *
 * 用 `bavail`（非特权用户可用块）而不是 `bfree`：Windows 上两者通常相同，
 * 但在 Linux 上 `bfree` 包含 root 保留块，用它判断会给出偏乐观的结论。
 */
export async function readFreeBytes(target: string, statfs: StatfsLike = defaultStatfs) {
	const stats = await statfs(target);
	return stats.bavail * stats.bsize;
}

/**
 * 断言剩余空间足够。
 *
 * 目录不存在时 `statfs` 会抛 `ENOENT`：交给调用方决定怎么处理（新建流程里父目录
 * 一定存在，图片下载时系列目录也一定存在），这里不吞掉，避免把「路径错了」当成「空间不足」。
 */
export async function assertDiskSpace(
	target: string,
	minBytes = SERVER.diskFreeMinBytes,
	statfs: StatfsLike = defaultStatfs,
) {
	const free = await readFreeBytes(target, statfs);
	if (free >= minBytes) {
		return free;
	}
	const message = `磁盘剩余空间不足（可用 ${formatBytes(free)}，需要至少 ${formatBytes(minBytes)}）`;
	throw new ApiError(Status.InsufficientStorage, message, message);
}
