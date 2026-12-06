import type { SeriesStoreStruct } from '~types/videos';
import { isIdPrefix } from './ids';

/**
 * 当前程序支持的库文件世代。
 *
 * 世代号只增不减；`version` 高于支持值时**拒绝加载该库**，禁止「尽力读」——
 * 把未知版本当当前版本读会静默丢弃新字段，下一次保存就是数据丢失。
 */
export const LIBRARY_VERSION = 2;

/**
 * v2 库文件形状：`<库根>/.data/library.json`。
 *
 * 文件位置也是世代的一部分：v1 = 根 `.video.json`（数组、绝对路径 id），v2 = 本文件。
 */
export interface LibraryFile {
	version: typeof LIBRARY_VERSION;
	/** 库前缀：12 位小写 hex，跨库唯一，随片库一起搬走 */
	idPrefix: string;
	series: SeriesStoreStruct[];
}

export type LibraryFileErrorKind = 'invalid' | 'unsupported-version';

/** 库文件内容不合法：调用方必须拒绝加载并提示备份，绝不能拿空库覆盖 */
export class LibraryFileError extends Error {
	constructor(
		message: string,
		readonly kind: LibraryFileErrorKind = 'invalid',
	) {
		super(message);
		this.name = 'LibraryFileError';
	}
}

export function createLibraryFile(idPrefix: string): LibraryFile {
	return { version: LIBRARY_VERSION, idPrefix, series: [] };
}

/**
 * 解码 v2 库文件。
 *
 * 兼容「有合法前缀、没有 `version`」的历史开发态文件（按 v2 加载，随后补写 `version`）；
 * 其余情况一律按错误处理，不猜、不重建。
 */
export function decodeLibrary(raw: unknown): LibraryFile {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
		throw new LibraryFileError('库文件内容不是对象（可能是旧格式数组）');
	}
	const record = raw as Record<string, unknown>;
	const version = record.version;
	if (version !== undefined) {
		if (typeof version !== 'number' || !Number.isInteger(version)) {
			throw new LibraryFileError('库文件 version 字段不是整数');
		}
		if (version > LIBRARY_VERSION) {
			throw new LibraryFileError(
				`库文件版本 ${version} 高于当前程序支持值 ${LIBRARY_VERSION}，请升级程序`,
				'unsupported-version',
			);
		}
		if (version !== LIBRARY_VERSION) {
			throw new LibraryFileError(`不支持的库文件版本 ${version}`);
		}
	}
	if (!isIdPrefix(record.idPrefix)) {
		throw new LibraryFileError('库文件缺少合法的 idPrefix');
	}
	if (!Array.isArray(record.series)) {
		throw new LibraryFileError('库文件 series 字段不是数组');
	}
	// 逐项校验最小形状：缺 id 的系列说明文件已损坏，不能进入业务层再逐个报错。
	for (const item of record.series) {
		if (!item || typeof item !== 'object' || Array.isArray(item)) {
			throw new LibraryFileError('库文件中存在非对象的系列记录');
		}
		const series = item as Record<string, unknown>;
		if (typeof series.id !== 'string' || !series.id) {
			throw new LibraryFileError('库文件中存在缺少 id 的系列记录');
		}
		if (!Array.isArray(series.seasons)) {
			throw new LibraryFileError(`系列 ${series.id} 的 seasons 字段不是数组`);
		}
	}
	return {
		version: LIBRARY_VERSION,
		idPrefix: record.idPrefix,
		series: record.series as SeriesStoreStruct[],
	};
}

/**
 * 写盘前的规范化：保证世代号，并清掉配置里不允许出现的绝对路径。
 *
 * `series[].path` 在 v2 中不落盘（DTO 由「库根 + 系列目录名」派生）；迁移脚本删过一次，
 * 这里再兜一层，避免手工编辑或旧开发残留把它写回去。
 */
export function prepareWrite(file: LibraryFile): LibraryFile {
	file.version = LIBRARY_VERSION;
	for (const series of file.series) {
		delete (series as { path?: unknown }).path;
	}
	return file;
}
