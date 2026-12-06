import crypto from 'node:crypto';

/** 库前缀长度（hex 字符数）：48 bit，碰撞概率可忽略 */
export const ID_PREFIX_LENGTH = 12;

const ID_PREFIX_PATTERN = /^[a-f0-9]{12}$/;

export function isIdPrefix(value: unknown): value is string {
	return typeof value === 'string' && ID_PREFIX_PATTERN.test(value);
}

export function md5(value: string) {
	return crypto.createHash('md5').update(value).digest('hex');
}

/**
 * 库内相对路径的归一化（运行时唯一规则）。
 *
 * 1. 各段单独 `trim()`；
 * 2. 统一用 POSIX `/` 拼接，保证 Windows 迁到 Linux 仍得到同一串；
 * 3. 整体 `NFC`：macOS 常用 NFD 存文件名，不归一化会在跨系统迁移时产生不同字节 → 不同 id。
 *
 * 不做大小写折叠：大小写是真实目录名的一部分。
 */
export function normalizeRelativePath(segments: readonly string[]) {
	const joined = segments
		.map((segment) => segment.trim())
		.filter(Boolean)
		.join('/');
	// 两种分隔符都归一化：调用方可能传绝对路径的相对部分（Windows 上带 `\`）。
	return joined
		.split(/[\\/]+/)
		.filter(Boolean)
		.join('/')
		.normalize('NFC');
}

/**
 * 实体 id：`md5(idPrefix + "/" + 库内相对路径)`。
 *
 * 与机器、盘符、挂载点无关；系列、季、集共用一套规则。
 * **id 只允许在这里算**，出现第二处 `createHash('md5')` 就是 bug。
 */
export function makeEntityId(idPrefix: string, segments: readonly string[]) {
	return md5(`${idPrefix}/${normalizeRelativePath(segments)}`);
}

/** 生成一个不与 `existing` 冲突的库前缀；8 次都撞上直接报错（概率可忽略，报错比静默重复安全） */
export function createIdPrefix(existing: ReadonlySet<string>): string {
	for (let index = 0; index < 8; index++) {
		const prefix = crypto.randomBytes(ID_PREFIX_LENGTH / 2).toString('hex');
		if (!existing.has(prefix)) {
			return prefix;
		}
	}
	throw new Error('无法生成唯一库前缀');
}
