/**
 * 本地视频文件名的解析。
 *
 * 集号解析已上移到 `src/utils/episode-number.ts`（蜜柑的资源标题也要用同一套规则），
 * 这里只留下「特别篇标记」与自然排序这两个仅本模块使用的函数。
 *
 * 顺序的依据仍然是编号：`00-特别篇.mp4` 的 00 会让它排在 01 之前。
 * 纯字符串排序不可用 —— 方括号开头的文件名会被排到数字文件名之前，混排目录整季错位。
 */

/**
 * 文件名是否带特别篇标记。
 *
 * 只用于「解析不出集号」时的兜底归属，不能反过来推断内容：
 * `00-特别篇.mp4` 实际是第 0 集正片，标记与内容不符的情况真实存在。
 */
export function hasSpecialMarker(fileName: string) {
	return /(^|[^a-z])(sp|ova|oad|nced|ncop|special|特别篇|特別篇|番外)([^a-z]|$)/i.test(
		fileName.replace(/\.\w+$/, ''),
	);
}

/** 文件名自然排序：数字按数值比较，其余按中文区域规则 */
export function naturalCompare(a: string, b: string) {
	return a.localeCompare(b, 'zh-CN', { numeric: true });
}
