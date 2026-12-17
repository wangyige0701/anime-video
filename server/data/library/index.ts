import { isUndefined } from '@wang-yige/utils';
import path from 'node:path';
import fs from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import type { SeriesStoreStruct } from '~types/videos';
import { Data } from '../data';
import {
	DATA_DIR_NAME,
	INIT_MARKER_NAME,
	LIBRARY_FILE_NAME,
	dataDirOf,
	ensureDataDir,
	legacyLibraryFileName,
	legacyLibraryFileOf,
	libraryFileOf,
} from '~server/src/library/paths';
import {
	LIBRARY_VERSION,
	LibraryFileError,
	createLibraryFile,
	decodeLibrary,
	prepareWrite,
	type LibraryFile,
} from './file';
import { createIdPrefix, makeEntityId, normalizeRelativePath } from './ids';

/** 运行时遇到旧格式库时抛出的固定码：启动断言与 `library scope` 共用 */
export const E_LIBRARY_NEEDS_MIGRATION = 'E_LIBRARY_NEEDS_MIGRATION';

export type LibraryErrorCode =
	| 'needs-migration'
	| 'conflict'
	| 'damaged'
	| 'invalid'
	| 'unsupported-version'
	| 'missing';

/**
 * 库文件不可用。
 *
 * 这是断言，不是引导流程：没有「跳过该根继续启动」这种分支。
 * 旧文件残留时拒绝加载，只为一件事——不让它被当成新库重扫后覆盖掉备份。
 */
export class LibraryError extends Error {
	constructor(
		message: string,
		readonly code: LibraryErrorCode,
	) {
		super(message);
		this.name = 'LibraryError';
	}
}

export type LibraryStateKind =
	| 'v2'
	| 'new'
	| 'needs-migration'
	| 'conflict'
	| 'damaged'
	| 'invalid'
	| 'unsupported-version'
	| 'missing';

/**
 * 库现状（只读诊断，不写任何文件）。
 *
 * `library status` / `library scope` 用它输出表格：正常加载失败时也要能说清「是哪种问题」。
 */
export interface LibraryInspection {
	root: string;
	exists: boolean;
	state: LibraryStateKind;
	message?: string;
	filePath: string;
	/** 库文件位置：`.data/library.json`、根旧格式文件、两代并存或都没有 */
	fileLocation: 'data' | 'legacy' | 'both' | 'none';
	version?: number;
	/** 原始库文件里是否已有 `version` 字段（缺失的旧开发版文件由 `load()` 补写一次） */
	hasVersion?: boolean;
	idPrefix?: string;
	seriesCount?: number;
	legacySeriesCount?: number;
}

async function isDirectory(target: string) {
	try {
		return (await fs.stat(target)).isDirectory();
	} catch {
		return false;
	}
}

async function tryReadJson(filePath: string): Promise<unknown> {
	return JSON.parse(await fs.readFile(filePath, 'utf-8'));
}

function hasEntry(entries: string[], name: string) {
	return entries.some((entry) => entry.toLowerCase() === name.toLowerCase());
}

/**
 * 诊断库根目录的磁盘状态，按「世代判定表」给出唯一结论。
 *
 * 判定只看文件内容与位置，不看 `settings.json`，避免出现「配置说 v2、文件还是数组」的双重真相。
 */
export async function inspectLibrary(root: string): Promise<LibraryInspection> {
	const resolvedRoot = path.resolve(root);
	const filePath = libraryFileOf(resolvedRoot);
	const exists = await isDirectory(resolvedRoot);
	if (!exists) {
		return { root: resolvedRoot, exists, state: 'missing', filePath, fileLocation: 'none' };
	}

	const legacyPath = legacyLibraryFileOf(resolvedRoot);
	const [libraryExists, legacyExists] = await Promise.all([
		fs.access(filePath).then(
			() => true,
			() => false,
		),
		fs.access(legacyPath).then(
			() => true,
			() => false,
		),
	]);
	const fileLocation = libraryExists ? (legacyExists ? 'both' : 'data') : legacyExists ? 'legacy' : 'none';

	if (libraryExists && legacyExists) {
		return {
			root: resolvedRoot,
			exists,
			state: 'conflict',
			message: `.data/${LIBRARY_FILE_NAME} 与 ${legacyLibraryFileName} 同时存在，请确认保留哪一份`,
			filePath,
			fileLocation,
		};
	}

	if (libraryExists) {
		try {
			const raw = await tryReadJson(filePath);
			const file = decodeLibrary(raw);
			return {
				root: resolvedRoot,
				exists,
				state: 'v2',
				filePath,
				fileLocation,
				version: (raw as { version?: number })?.version ?? LIBRARY_VERSION,
				hasVersion: !isUndefined((raw as { version?: unknown })?.version),
				idPrefix: file.idPrefix,
				seriesCount: file.series.length,
			};
		} catch (error) {
			const isFileError = error instanceof LibraryFileError;
			// 「有文件、无前缀、系列为空」等价于新库：没有可丢的数据，生成前缀即可。
			// 只要有系列记录就必须拒绝——残缺文件不能猜前缀，猜错等于把整库 id 换掉。
			if (isFileError && isEmptyLibraryFile(await tryReadJson(filePath).catch(() => null))) {
				return { root: resolvedRoot, exists, state: 'new', filePath, fileLocation };
			}
			return {
				root: resolvedRoot,
				exists,
				state: isFileError && error.kind === 'unsupported-version' ? 'unsupported-version' : 'invalid',
				message: error instanceof Error ? error.message : String(error),
				filePath,
				fileLocation,
			};
		}
	}

	if (legacyExists) {
		// 只识别「根目录数组」这一种历史格式；v2 形状的文件出现在根目录属于旧开发版本遗留，
		// 迁移脚本只处理 v1→v2 一种语义，不接管这种混合状态。
		try {
			const raw = await tryReadJson(legacyPath);
			if (Array.isArray(raw)) {
				return {
					root: resolvedRoot,
					exists,
					state: 'needs-migration',
					message: `库 ${resolvedRoot} 仍是旧格式（${legacyLibraryFileName}）`,
					filePath: legacyPath,
					fileLocation,
					legacySeriesCount: raw.length,
				};
			}
			return {
				root: resolvedRoot,
				exists,
				state: 'invalid',
				message: `根目录 ${legacyLibraryFileName} 不是旧格式数组，疑似旧开发版本遗留，请手工确认后搬进 .data 或删除`,
				filePath: legacyPath,
				fileLocation,
			};
		} catch (error) {
			return {
				root: resolvedRoot,
				exists,
				state: 'invalid',
				message: error instanceof Error ? error.message : String(error),
				filePath: legacyPath,
				fileLocation,
			};
		}
	}

	const dataDirectory = dataDirOf(resolvedRoot);
	if (await isDirectory(dataDirectory)) {
		const entries = await fs.readdir(dataDirectory);
		// Windows 会在被「自定义/隐藏」的目录里生成 desktop.ini，它不是用户数据。
		const meaningful = entries.filter((entry) => entry.toLowerCase() !== 'desktop.ini');
		if (!meaningful.length) {
			return { root: resolvedRoot, exists, state: 'new', filePath, fileLocation };
		}
		if (hasEntry(meaningful, INIT_MARKER_NAME)) {
			return {
				root: resolvedRoot,
				exists,
				state: 'damaged',
				message: `.data 中存在 ${INIT_MARKER_NAME} 但缺少 ${LIBRARY_FILE_NAME}，请从 .data/backup 恢复`,
				filePath,
				fileLocation,
			};
		}
		return {
			root: resolvedRoot,
			exists,
			state: 'damaged',
			message: `.data 中存在无法识别的文件（${meaningful.slice(0, 3).join(', ')}），请确认是否可改名后重试`,
			filePath,
			fileLocation,
		};
	}

	return { root: resolvedRoot, exists, state: 'new', filePath, fileLocation };
}

/** `.data/library.json` 里没有任何系列记录（前缀缺失时据此判定「可当新库处理」） */
function isEmptyLibraryFile(raw: unknown) {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
		return false;
	}
	const record = raw as Record<string, unknown>;
	// 版本高于支持值时必须走「拒绝加载」，不能被当成空库覆盖：那可能是新版本写的文件。
	if (!isUndefined(record.version) && record.version !== LIBRARY_VERSION) {
		return false;
	}
	return Array.isArray(record.series) && record.series.length === 0;
}

async function writeLibraryFile(filePath: string, file: LibraryFile) {
	const tmpPath = `${filePath}.tmp-${randomBytes(4).toString('hex')}`;
	await fs.writeFile(tmpPath, JSON.stringify(file), 'utf-8');
	await fs.rename(tmpPath, filePath);
}

function toPosixRelative(relative: string) {
	return relative.split(path.sep).join('/').normalize('NFC');
}

/**
 * 一个允许根目录及其库文件。
 *
 * 门面只暴露 `makeId`、图序编解码与读写：`idPrefix` 只给 CLI、诊断与迁移用，业务代码不该读。
 * 内部用 `Data` 持有磁盘载荷（与改造前一致），因此嵌套修改仍会自动标脏并防抖落盘。
 */
export class LibraryRoot {
	private static roots = new Map<string, LibraryRoot>();

	private constructor(
		/** 配置里的根目录（`path.resolve` 后） */
		readonly root: string,
		/** `fs.realpath(root)`：识别「同一物理库被 Junction 配置了两次」 */
		readonly physicalRoot: string,
		readonly idPrefix: string,
		private readonly data: Data<LibraryFile>,
	) {}

	/** 固定为 `<root>/.data/library.json` */
	get filePath() {
		return libraryFileOf(this.root);
	}

	/**
	 * 加载单个库；已加载的直接返回。
	 *
	 * 只在服务启动、`dir add` 与测试里调用。文件内容非法时抛 `LibraryError`，不做任何兜底。
	 *
	 * @param knownPrefixes 本次要一起加载的所有库前缀，用于新库生成前缀时排重；
	 *                      不传时只与已加载实例比较（单库场景下不存在跨库冲突）
	 * @param knownInspection 调用方刚做过的诊断结果（`loadAll` 统一预检时复用），
	 *                        避免对同一份大库文件重复读取与逐条校验
	 */
	static async load(
		root: string,
		knownPrefixes?: ReadonlySet<string>,
		knownInspection?: LibraryInspection,
	): Promise<LibraryRoot> {
		const resolvedRoot = path.resolve(root);
		const cached = LibraryRoot.roots.get(resolvedRoot);
		if (cached) {
			return cached;
		}

		// 符号链接/Junction 指向同一物理库时复用实例：那是同一份数据，不是前缀冲突。
		const physicalRoot = await fs.realpath(resolvedRoot).catch(() => resolvedRoot);
		for (const library of new Set(LibraryRoot.roots.values())) {
			if (library.physicalRoot === physicalRoot) {
				LibraryRoot.roots.set(resolvedRoot, library);
				return library;
			}
		}

		const inspection = knownInspection ?? (await inspectLibrary(resolvedRoot));
		if (inspection.state === 'missing') {
			throw new LibraryError(`库根目录 ${resolvedRoot} 不存在`, 'missing');
		}
		if (inspection.state === 'needs-migration') {
			throw new LibraryError(
				`${E_LIBRARY_NEEDS_MIGRATION}: ${inspection.message}，先运行 scripts/migrate-library.ts --root "${resolvedRoot}" --stage all --apply`,
				'needs-migration',
			);
		}
		if (inspection.state !== 'v2' && inspection.state !== 'new') {
			throw new LibraryError(
				`库 ${resolvedRoot} 不可用：${inspection.message ?? inspection.state}`,
				inspection.state === 'conflict'
					? 'conflict'
					: inspection.state === 'unsupported-version'
						? 'unsupported-version'
						: inspection.state === 'damaged'
							? 'damaged'
							: 'invalid',
			);
		}

		const filePath = inspection.filePath;
		let idPrefix: string;
		if (inspection.state === 'v2') {
			idPrefix = inspection.idPrefix!;
			// 「有合法前缀、缺 version」等价 v2，启动时补写一次。诊断结果已解析过原始文件，
			// 正常带 version 的库不再为判断它重读一遍整库。
			if (inspection.hasVersion === false) {
				const raw = await tryReadJson(filePath);
				await writeLibraryFile(filePath, decodeLibrary(raw));
			}
		} else {
			// 同一次 loadAll 里可能连续创建多个空库：生成后必须立刻登记，
			// 否则后一个只跟「调用方传入的旧集合」比较，理论上会撞上前一个。
			const known = knownPrefixes ?? LibraryRoot.collectLoadedPrefixes();
			if (known instanceof Set) {
				idPrefix = createIdPrefix(known);
				known.add(idPrefix);
			} else {
				idPrefix = createIdPrefix(known);
			}
			await ensureDataDir(resolvedRoot);
			await writeLibraryFile(filePath, createLibraryFile(idPrefix));
			await fs.writeFile(
				path.join(dataDirOf(resolvedRoot), INIT_MARKER_NAME),
				JSON.stringify({ createdAt: new Date().toISOString(), version: LIBRARY_VERSION }),
				'utf-8',
			);
		}

		const data = Data.instance<LibraryFile>(filePath, createLibraryFile(idPrefix));
		// 先读一次，让文件形状错误在启动阶段就暴露，而不是等某个请求才 500。
		await data.read();
		const library = new LibraryRoot(resolvedRoot, physicalRoot, idPrefix, data);
		LibraryRoot.roots.set(resolvedRoot, library);
		return library;
	}

	/**
	 * 加载全部配置根目录，并做跨库前缀唯一性检查。
	 *
	 * 只在服务启动与目录变更后调用；扫描路径只读已加载实例，不重复解析库文件。
	 */
	static async loadAll(roots: readonly string[]): Promise<void> {
		const resolvedRoots = [...new Set(roots.map((root) => path.resolve(root)))];
		// 白名单里已经移除的根目录要连内存快照一起丢掉，否则它仍会被后续 scan 的缓存命中。
		for (const [key, library] of LibraryRoot.roots) {
			if (!resolvedRoots.includes(key)) {
				LibraryRoot.roots.delete(key);
				await Data.discard(library.filePath);
			}
		}
		const knownPrefixes = new Set<string>();
		const inspections = new Map<string, LibraryInspection>();
		for (const root of resolvedRoots) {
			const inspection = await inspectLibrary(root);
			inspections.set(root, inspection);
			if (inspection.idPrefix) {
				knownPrefixes.add(inspection.idPrefix);
			}
		}

		for (const root of resolvedRoots) {
			const inspection = inspections.get(root)!;
			// 配置里残留的已删除根目录不算错误：扫描会跳过它，与改造前一致。
			if (inspection.state === 'missing') {
				continue;
			}
			await LibraryRoot.load(root, knownPrefixes, inspection);
		}

		const groups = new Map<string, LibraryRoot[]>();
		for (const root of resolvedRoots) {
			const library = LibraryRoot.roots.get(root);
			if (!library) {
				continue;
			}
			const group = groups.get(library.idPrefix) ?? [];
			if (!group.includes(library)) {
				group.push(library);
			}
			groups.set(library.idPrefix, group);
		}
		const conflicts = [...groups.entries()].filter(([, libraries]) => libraries.length > 1);
		if (conflicts.length) {
			const detail = conflicts
				.map(([prefix, libraries]) => `${prefix}: ${libraries.map((library) => library.root).join(' / ')}`)
				.join('；');
			throw new LibraryError(
				`库前缀重复（复制整库导致的冲突），两个库都不参与索引：${detail}，用 library reset-prefix 修复副本`,
				'conflict',
			);
		}
	}

	/** 同步取已加载实例；未加载直接抛错，不回退、不重建 */
	static get(root: string): LibraryRoot {
		const library = LibraryRoot.roots.get(path.resolve(root));
		if (!library) {
			throw new Error(`库 ${root} 尚未加载，先调用 LibraryRoot.loadAll()`);
		}
		return library;
	}

	/**
	 * 该根目录是否已加载。
	 *
	 * 扫描路径用它区分「目录不存在」与「目录存在但库没加载」（旧格式库登记失败、
	 * 运行中新增目录）：两种情况都不能当空库处理，否则会把跨库引用清掉或直接 500。
	 */
	static isLoaded(root: string): boolean {
		return LibraryRoot.roots.has(path.resolve(root));
	}

	/**
	 * 等待全部已加载库的挂起写入落盘。
	 *
	 * 进程退出前必须调用：`Data` 的落盘是 500ms 防抖，扫描/规范化这类后台写不经过
	 * 请求里的 `waitDataSave()`，直接 `process.exit()` 会把最后一次修改留在定时器里丢掉。
	 * 同一个物理库可能被多个根目录共用，按实例集合去重，避免并发写同一条队列。
	 */
	static async flushAll(): Promise<void> {
		const libraries = new Set(LibraryRoot.roots.values());
		// 退出前不能等防抖窗口：用 flush 取消定时器并立即写完挂起的修改。
		await Promise.all([...libraries].map((library) => library.flush()));
	}

	/** 丢弃门面缓存（扫描刷新与目录变更后由调用方触发） */
	static invalidate(root?: string) {
		if (root) {
			LibraryRoot.roots.delete(path.resolve(root));
			return;
		}
		LibraryRoot.roots.clear();
	}

	/**
	 * 丢弃门面缓存与内存快照。
	 *
	 * 只在库文件被整体删除/重建后使用（测试夹具、迁移后重载）。普通刷新只能调 `invalidate()`：
	 * 业务层仍持有旧的配置代理，把 Data 也丢掉会让两边指向不同的数组。
	 */
	static async reset(root?: string) {
		if (root) {
			const resolvedRoot = path.resolve(root);
			const library = LibraryRoot.roots.get(resolvedRoot);
			LibraryRoot.roots.delete(resolvedRoot);
			if (library) {
				await Data.discard(library.filePath);
			}
			return;
		}
		const libraries = new Set(LibraryRoot.roots.values());
		LibraryRoot.roots.clear();
		await Promise.all([...libraries].map((library) => Data.discard(library.filePath)));
	}

	static findByPrefix(prefix: string): LibraryRoot | undefined {
		for (const library of new Set(LibraryRoot.roots.values())) {
			if (library.idPrefix === prefix) {
				return library;
			}
		}
		return void 0;
	}

	private static collectLoadedPrefixes() {
		return new Set([...LibraryRoot.roots.values()].map((library) => library.idPrefix));
	}

	/** 由相对路径段生成实体 id */
	makeId(...segments: string[]): string {
		return makeEntityId(this.idPrefix, segments);
	}

	/** 图序键 `<idPrefix>/<相对路径>` → 绝对路径；解析不到的（库已移除）直接跳过 */
	decodeImageOrder(stored: readonly string[]): string[] {
		const result: string[] = [];
		for (const key of stored) {
			if (typeof key !== 'string') {
				continue;
			}
			const index = key.indexOf('/');
			if (index <= 0) {
				continue;
			}
			const segments = key.slice(index + 1).split('/');
			// 键是「前缀 + 库内相对路径」，出现 `..`/空段说明文件被手改或损坏：
			// 拼出来的路径会逃出库根，直接跳过（读取层只负责解码，不做越界修补）。
			if (!segments.length || segments.some((segment) => !segment || segment === '.' || segment === '..')) {
				continue;
			}
			const library = LibraryRoot.findByPrefix(key.slice(0, index));
			if (!library) {
				continue;
			}
			result.push(path.join(library.root, ...segments));
		}
		return result;
	}

	/** 绝对路径 → 图序键；不属于任何已加载库的路径跳过（成员库被移除后的残留） */
	encodeImageOrder(absolute: readonly string[]): string[] {
		const result: string[] = [];
		for (const image of absolute) {
			const owner = LibraryRoot.locate(image);
			if (!owner) {
				continue;
			}
			result.push(`${owner.library.idPrefix}/${toPosixRelative(owner.relative)}`);
		}
		return result;
	}

	private static locate(target: string) {
		const resolved = path.resolve(target);
		for (const library of new Set(LibraryRoot.roots.values())) {
			const relative = path.relative(library.root, resolved);
			if (!relative || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
				continue;
			}
			return { library, relative };
		}
		return null;
	}

	/** 库文件中的 series 数组（代理对象，原地修改即标脏） */
	async read(): Promise<SeriesStoreStruct[]> {
		const file = await this.data.read();
		return file.series;
	}

	async save(): Promise<void> {
		prepareWrite(await this.data.read());
		await this.data.save();
	}

	/**
	 * 立即落盘并等待当前版本持久化完成。
	 *
	 * 交互写接口走这里，不再被 `dataFileSaveDelay` 防抖窗口拖慢响应；
	 * 扫描/规范化内部仍走 `save()`，让连续扫描产生的修改合并为一次写盘。
	 */
	async flush(): Promise<void> {
		prepareWrite(await this.data.read());
		await this.data.flush();
	}

	/** 库内某文件的相对路径（POSIX），用于图序键与诊断输出 */
	relativeOf(absolute: string) {
		return normalizeRelativePath(path.relative(this.root, absolute).split(path.sep));
	}
}

export { DATA_DIR_NAME, LIBRARY_FILE_NAME, LIBRARY_VERSION };
