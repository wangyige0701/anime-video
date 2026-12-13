/**
 * 回收目录（`.trash/episodes`）的总览与删除结果。
 *
 * 与服务端 `server/src/library/trash.ts` 对应。换源时被替换下来的旧片源会移到
 * 各库根的这个目录里，之前没有任何界面能看到或清理；这里只做「列出 + 删除」，
 * 不提供恢复（移动回季目录会让集 id 再变一次）。
 */

/** 回收目录里的一个文件 */
export interface TrashFile {
	/** 文件名（带换源时加的时间戳前缀），已去掉绝对路径 */
	name: string;
	size: number;
	/** ISO 时间：被移进回收目录的时刻 */
	modifiedAt: string;
}

/** 一个库根的回收占用 */
export interface TrashRoot {
	root: string;
	files: TrashFile[];
	count: number;
	size: number;
}

/** 所有库根的回收总览（只含有内容的根） */
export interface TrashView {
	roots: TrashRoot[];
	count: number;
	size: number;
}

/** 删除结果：删了几个、释放多少字节 */
export interface TrashDeleteResult {
	deleted: number;
	freed: number;
}
