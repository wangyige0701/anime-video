/**
 * 一次性库迁移：v1（根目录 `.video.json`，数组、绝对路径 id）→ v2（`.data/library.json`）。
 *
 * 为什么是一次性脚本而不是常驻 CLI：运行时只认 v2（`09`），迁移只做一次；执行 + 验收后
 * 本文件应当删除（`git show` 可取回）。脚本自带 v1 解码，不向 `server/src` 留任何旧格式知识。
 *
 * 用法（tsx 的 cwd 是 server，路径一律写绝对路径）：
 *   pnpm --filter server exec tsx ../scripts/migrate-library.ts --stage data --dry-run
 *   pnpm --filter server exec tsx ../scripts/migrate-library.ts --stage data --apply --yes
 *   pnpm --filter server exec tsx ../scripts/migrate-library.ts --stage images --apply --yes
 *
 * 参数：--root <path> / --stage data|images|all / --dry-run / --apply / --yes /
 *       --skip-empty / --json / --data-dir <path>
 *
 * 安全约定：默认 dry-run；`--apply` 必须配 `--yes`；服务运行中拒绝执行；失败整批回滚。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import { createHash, randomBytes } from 'node:crypto';
import { hostname as machineHostname } from 'node:os';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';

const LIBRARY_VERSION = 2;
const LOCK_STALE_MS = 24 * 60 * 60 * 1000;

export type MigrationStage = 'data' | 'images' | 'all';
export type RootKind = 'v1' | 'v2' | 'empty';

export interface MigrationOptions {
	/** 显式根目录；缺省从目录白名单读取（CLI 默认）。测试用它避免碰真实白名单。 */
	roots?: string[];
	stage: MigrationStage;
	apply: boolean;
	yes: boolean;
	skipEmpty: boolean;
	json: boolean;
	dataDir?: string;
	/** 只迁移指定根（要求它不引用范围外的 id） */
	root?: string;
	/** 测试/演练用：跳过服务停机检测 */
	skipStopCheck?: boolean;
}

interface LegacyEpisode {
	id?: string;
	sort?: number;
	path?: string;
	extension?: string;
	title?: string;
	kind?: string;
	sourceId?: string;
}
interface LegacySeason {
	id?: string;
	sort?: number;
	path?: string;
	title?: string;
	description?: string;
	date?: unknown;
	types?: unknown;
	status?: number;
	images?: unknown;
	image?: unknown;
	subjectIds?: unknown;
	asEntry?: boolean;
	hostSeasonId?: string;
	episodes?: LegacyEpisode[];
}
interface LegacySeries {
	id?: string;
	path?: string;
	name?: string;
	title?: string;
	images?: unknown;
	description?: string;
	date?: unknown;
	types?: unknown;
	status?: number;
	mergedIds?: string[];
	mergedSeasonOrder?: string[];
	mergedImageOrder?: string[];
	seasons?: LegacySeason[];
}

interface RootPlan {
	root: string;
	kind: RootKind;
	prefix?: string;
	legacyPath?: string;
	series: LegacySeries[];
	report: RootReport;
}

interface RootReport {
	root: string;
	kind: RootKind;
	prefix?: string;
	series: number;
	seasons: number;
	episodes: number;
	rewritten: { mergedIds: number; mergedSeasonOrder: number; mergedImageOrder: number; hostSeasonId: number };
	dropped: Array<{ field: string; value: string }>;
	backupFile?: string;
	images?: { moved: number; renamed: number; skipped: number };
}

/** 全局映射：旧 id → 新 id；迁移脚本内唯一允许计算「绝对路径 md5」的地方 */
interface GlobalMaps {
	series: Map<string, string>;
	seasons: Map<string, string>;
	episodes: Map<string, string>;
	/** 已存在的 v2 实体 id：v1 引用它们时应当原样保留，不参与重映射 */
	v2: { series: Set<string>; seasons: Set<string>; episodes: Set<string> };
}

const runtime = await loadRuntime();

export async function runMigration(options: MigrationOptions): Promise<{ plans: RootPlan[]; applied: boolean }> {
	if (options.dataDir) {
		process.env.ANIME_VIDEO_DATA_DIR = path.resolve(options.dataDir);
	}

	const roots = await resolveRoots(options);
	assertRootsDistinct(roots);

	const stages: MigrationStage[] = options.stage === 'all' ? ['data', 'images'] : [options.stage];

	const plans = await Promise.all(roots.map((root) => planRoot(root, options)));
	assertNoEmptyLibrary(plans, options);

	const needsData = stages.includes('data') && plans.some((plan) => plan.kind === 'v1');
	const needsImages = stages.includes('images');

	let applied = false;
	if (needsData) {
		applied = (await applyDataStage(plans, options)) || applied;
	}
	if (needsImages) {
		// images 阶段要求全部库已是 v2；apply 时 data 阶段刚写过，可继续
		applied = (await applyImagesStage(plans, options)) || applied;
	}

	return { plans, applied };
}

// region 运行时加载（必须晚于 dataDir / __APP_CONFIG__ 注入）
async function loadRuntime() {
	const { default: config } = await import('../shared/config-parser');
	// @ts-expect-error 脚本不走 `server/env.d.ts` 的全局声明链
	globalThis.__APP_CONFIG__ = config;
	const paths = await import('../server/src/library/paths');
	const library = await import('../server/data/library');
	const ids = await import('../server/data/library/ids');
	const { Common } = await import('../server/data/common');
	return {
		config,
		paths,
		inspectLibrary: library.inspectLibrary,
		makeEntityId: ids.makeEntityId,
		createIdPrefix: ids.createIdPrefix,
		Common,
	};
}
// endregion

// region 范围与前置检查
async function resolveRoots(options: MigrationOptions) {
	if (options.roots?.length) {
		return options.roots.map((root) => path.resolve(root));
	}
	const directories = await runtime.Common.getDirectories();
	let roots = directories.map((root) => path.resolve(root));
	if (options.root) {
		const target = path.resolve(options.root);
		if (!roots.includes(target)) {
			throw new Error(`--root ${target} 不在目录白名单内，先用 dir add 补全范围`);
		}
		roots = [target];
	}
	return roots;
}

function assertRootsDistinct(roots: string[]) {
	if (!roots.length) {
		throw new Error('迁移范围为空：目录白名单一个根目录都没有');
	}
	if (new Set(roots).size !== roots.length) {
		throw new Error(`迁移范围里有重复目录：${roots.join(' / ')}`);
	}
	for (const parent of roots) {
		for (const child of roots) {
			if (parent === child) {
				continue;
			}
			const relative = path.relative(parent, child);
			if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) {
				throw new Error(`根目录不能互相嵌套：${child} 位于 ${parent} 之内`);
			}
		}
	}
}

async function planRoot(root: string, options: MigrationOptions): Promise<RootPlan> {
	const inspection = await runtime.inspectLibrary(root);
	const report: RootReport = {
		root,
		kind: 'empty',
		series: 0,
		seasons: 0,
		episodes: 0,
		rewritten: { mergedIds: 0, mergedSeasonOrder: 0, mergedImageOrder: 0, hostSeasonId: 0 },
		dropped: [],
	};

	if (!inspection.exists) {
		throw new Error(`根目录不存在或不可访问：${root}`);
	}

	if (inspection.state === 'v2') {
		const raw = await readJson(inspection.filePath);
		const series = Array.isArray(raw?.series) ? (raw.series as LegacySeries[]) : [];
		report.kind = 'v2';
		report.prefix = inspection.idPrefix;
		report.series = series.length;
		report.seasons = series.reduce((count, item) => count + (item.seasons?.length ?? 0), 0);
		report.episodes = series.reduce(
			(count, item) =>
				count + (item.seasons ?? []).reduce((sum, season) => sum + (season.episodes?.length ?? 0), 0),
			0,
		);
		return { root, kind: 'v2', prefix: inspection.idPrefix, series, report };
	}

	if (inspection.state === 'needs-migration') {
		const raw = await readJson(inspection.filePath);
		if (!Array.isArray(raw)) {
			throw new Error(`${root} 的旧库文件不是数组，拒绝迁移`);
		}
		const series = raw as LegacySeries[];
		report.kind = 'v1';
		report.series = series.length;
		report.seasons = series.reduce((count, item) => count + (item.seasons?.length ?? 0), 0);
		report.episodes = series.reduce(
			(count, item) =>
				count + (item.seasons ?? []).reduce((sum, season) => sum + (season.episodes?.length ?? 0), 0),
			0,
		);
		assertLegacySeriesPaths(series, root);
		return { root, kind: 'v1', legacyPath: inspection.filePath, series, report };
	}

	if (inspection.state === 'new') {
		report.kind = 'empty';
		return { root, kind: 'empty', series: [], report };
	}

	throw new Error(`库 ${root} 不可迁移：${inspection.message ?? inspection.state}`);
}

function assertLegacySeriesPaths(series: LegacySeries[], root: string) {
	for (const item of series) {
		const seriesPath = item.path;
		if (typeof seriesPath !== 'string' || !seriesPath) {
			throw new Error(`旧库 ${root} 中存在缺少 path 的系列，无法核对范围`);
		}
		const relative = path.relative(root, path.resolve(seriesPath));
		if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
			throw new Error(`系列路径 ${seriesPath} 不在根目录 ${root} 内（根被搬动过或白名单配错）`);
		}
	}
}

function assertNoEmptyLibrary(plans: RootPlan[], options: MigrationOptions) {
	for (const plan of plans) {
		if (plan.kind === 'empty' && !options.skipEmpty) {
			throw new Error(
				`${plan.root} 没有任何库文件（既无 .data/library.json 也无旧 .video.json）。确认是空目录时加 --skip-empty`,
			);
		}
	}
}
// endregion

// region data 阶段
async function applyDataStage(plans: RootPlan[], options: MigrationOptions) {
	const v1Plans = plans.filter((plan) => plan.kind === 'v1');
	if (!v1Plans.length) {
		process.stdout.write('所有库都已是 v2，data 阶段无需执行。\n');
		return false;
	}

	// 写入前必须确认服务已停：运行中的服务持有内存快照，迁移后会被下一次写盘覆盖
	if (options.apply) {
		await assertServiceStopped(options);
	}

	// Phase A：只读，生成前缀与全局映射
	const existingPrefixes = new Set(plans.map((plan) => plan.prefix).filter((prefix): prefix is string => !!prefix));
	for (const plan of v1Plans) {
		plan.prefix = runtime.createIdPrefix(existingPrefixes);
		existingPrefixes.add(plan.prefix);
		plan.report.prefix = plan.prefix;
	}

	const maps = buildGlobalMaps(plans);
	assertNoMappingConflicts(maps);

	// 让每个 v1 计划生成目标内容（先算完再写）
	for (const plan of v1Plans) {
		plan.report.dropped = [];
		plan.report.rewritten = { mergedIds: 0, mergedSeasonOrder: 0, mergedImageOrder: 0, hostSeasonId: 0 };
	}

	const converted = new Map<RootPlan, { file: Record<string, unknown>; idmap: Record<string, unknown> }>();
	for (const plan of v1Plans) {
		converted.set(plan, convertRoot(plan, maps));
	}

	if (options.root) {
		// 只升一个根时，跨范围引用会被当成悬空值丢弃；宁可拒绝，也不静默丢合并关系
		for (const plan of v1Plans) {
			const external = plan.report.dropped.filter(
				(entry) =>
					(droppedIsForeignSeries(entry.field) && !maps.v2.series.has(entry.value)) ||
					(entry.field === 'mergedSeasonOrder' && !maps.v2.seasons.has(entry.value)),
			);
			if (external.length) {
				throw new Error(
					`${plan.root} 引用了迁移范围外的实体：${external.map((entry) => entry.value).join(', ')}。先把对应根加进白名单再整体迁移`,
				);
			}
		}
	}

	printPlan(plans, options);

	if (!options.apply) {
		return false;
	}
	if (!options.yes) {
		throw new Error('--apply 需要同时给出 --yes（迁移会改写库文件并删除旧文件）');
	}

	const timestamp = fileTimestamp();
	const written: Array<{ plan: RootPlan; backupFile: string }> = [];
	const lockFiles: string[] = [];
	try {
		// 先占锁再写：并发迁移会让两个进程交错写同一份库文件
		for (const plan of v1Plans) {
			await writeLock(plan.root);
			lockFiles.push(runtime.paths.lockFileOf(plan.root));
		}
		for (const plan of v1Plans) {
			const result = await writeRoot(plan, converted.get(plan)!, timestamp);
			written.push(result);
			planBackupReport(plan, result.backupFile);
		}
		printApplied(plans, options);
		return true;
	} catch (error) {
		await rollback(written);
		throw error;
	} finally {
		await Promise.all(lockFiles.map((file) => fs.rm(file, { force: true }).catch(() => void 0)));
	}
}

function buildGlobalMaps(plans: RootPlan[]): GlobalMaps {
	const maps: GlobalMaps = {
		series: new Map(),
		seasons: new Map(),
		episodes: new Map(),
		v2: { series: new Set(), seasons: new Set(), episodes: new Set() },
	};
	for (const plan of plans) {
		if (plan.kind === 'v2') {
			for (const series of plan.series) {
				if (typeof series.id === 'string') maps.v2.series.add(series.id);
				for (const season of series.seasons ?? []) {
					if (typeof season.id === 'string') maps.v2.seasons.add(season.id);
					for (const episode of season.episodes ?? []) {
						if (typeof episode.id === 'string') maps.v2.episodes.add(episode.id);
					}
				}
			}
			continue;
		}
		if (plan.kind !== 'v1' || !plan.prefix) {
			continue;
		}
		for (const series of plan.series) {
			const name = seriesNameOf(series, plan.root);
			const oldId = series.id;
			if (typeof oldId !== 'string' || !oldId) {
				throw new Error(`旧库 ${plan.root} 中存在缺少 id 的系列（${name}）`);
			}
			addMapping(maps.series, oldId, runtime.makeEntityId(plan.prefix, [name]), '系列', name);
			for (const season of series.seasons ?? []) {
				const seasonName = season.path;
				if (typeof season.id !== 'string' || typeof seasonName !== 'string' || !seasonName) {
					throw new Error(`系列 ${name} 中存在缺少 id/path 的季`);
				}
				addMapping(
					maps.seasons,
					season.id,
					runtime.makeEntityId(plan.prefix, [name, seasonName]),
					'季',
					`${name}/${seasonName}`,
				);
				for (const episode of season.episodes ?? []) {
					if (typeof episode.id !== 'string' || typeof episode.path !== 'string' || !episode.path) {
						throw new Error(`季 ${name}/${seasonName} 中存在缺少 id/path 的集`);
					}
					addMapping(
						maps.episodes,
						episode.id,
						runtime.makeEntityId(plan.prefix, [name, seasonName, episode.path]),
						'集',
						`${name}/${seasonName}/${episode.path}`,
					);
				}
			}
		}
	}
	return maps;
}

function addMapping(map: Map<string, string>, oldId: string, newId: string, kind: string, label: string) {
	const existing = map.get(oldId);
	if (existing && existing !== newId) {
		throw new Error(`${kind}旧 id ${oldId} 被两个实体使用（${label}），旧库已损坏`);
	}
	map.set(oldId, newId);
}

function droppedIsForeignSeries(field: string) {
	return field === 'mergedIds';
}

function assertNoMappingConflicts(maps: GlobalMaps) {
	const seen = new Map<string, string>();
	for (const [kind, ids] of [
		['series', maps.series],
		['seasons', maps.seasons],
		['episodes', maps.episodes],
	] as const) {
		for (const newId of ids.values()) {
			const previous = seen.get(newId);
			if (previous) {
				throw new Error(`新 id 冲突：${newId}（${previous} / ${kind}）`);
			}
			seen.set(newId, kind);
		}
	}
}

function convertRoot(plan: RootPlan, maps: GlobalMaps) {
	const prefix = plan.prefix!;
	const series = plan.series.map((item) => convertSeries(plan, item, maps, prefix));
	// 每个库只写自己的映射：前端合并全部库的 idmap，跨库引用靠对方那份补齐
	const idmapSeries: Record<string, string> = {};
	const idmapSeasons: Record<string, string> = {};
	const idmapEpisodes: Record<string, string> = {};
	for (const series of plan.series) {
		if (typeof series.id === 'string' && maps.series.has(series.id)) {
			idmapSeries[series.id] = maps.series.get(series.id)!;
		}
		for (const season of series.seasons ?? []) {
			if (typeof season.id === 'string' && maps.seasons.has(season.id)) {
				idmapSeasons[season.id] = maps.seasons.get(season.id)!;
			}
			for (const episode of season.episodes ?? []) {
				if (typeof episode.id === 'string' && maps.episodes.has(episode.id)) {
					idmapEpisodes[episode.id] = maps.episodes.get(episode.id)!;
				}
			}
		}
	}
	return {
		file: { version: LIBRARY_VERSION, idPrefix: prefix, series },
		idmap: {
			generatedAt: new Date().toISOString(),
			prefix,
			series: idmapSeries,
			seasons: idmapSeasons,
			episodes: idmapEpisodes,
		},
	};
}

function convertSeries(plan: RootPlan, item: LegacySeries, maps: GlobalMaps, prefix: string) {
	const name = seriesNameOf(item, plan.root);
	const seriesPath = path.resolve(item.path!);
	const report = plan.report;

	const mergedIds: string[] = [];
	for (const oldId of item.mergedIds ?? []) {
		const next = maps.series.get(oldId) ?? (maps.v2.series.has(oldId) ? oldId : undefined);
		if (next) mergedIds.push(next);
		else report.dropped.push({ field: 'mergedIds', value: oldId });
	}
	const mergedSeasonOrder: string[] = [];
	for (const oldId of item.mergedSeasonOrder ?? []) {
		const next = maps.seasons.get(oldId) ?? (maps.v2.seasons.has(oldId) ? oldId : undefined);
		if (next) mergedSeasonOrder.push(next);
		else report.dropped.push({ field: 'mergedSeasonOrder', value: oldId });
	}
	const mergedImageOrder: string[] = [];
	for (const absolute of item.mergedImageOrder ?? []) {
		const relative = path.relative(seriesPath, path.resolve(absolute)).split(path.sep).join('/');
		if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
			report.dropped.push({ field: 'mergedImageOrder', value: absolute });
			continue;
		}
		mergedImageOrder.push(`${prefix}/${name}/${relative}`);
	}
	report.rewritten.mergedIds = mergedIds.length;
	report.rewritten.mergedSeasonOrder = mergedSeasonOrder.length;
	report.rewritten.mergedImageOrder = mergedImageOrder.length;

	const seasons = (item.seasons ?? []).map((season) => {
		const seasonName = season.path!;
		const host = season.hostSeasonId;
		const hostSeasonId = host ? (maps.seasons.get(host) ?? (maps.v2.seasons.has(host) ? host : '')) : '';
		if (host && !hostSeasonId) report.dropped.push({ field: 'hostSeasonId', value: host });
		if (hostSeasonId) report.rewritten.hostSeasonId += 1;
		return {
			id: runtime.makeEntityId(prefix, [name, seasonName]),
			sort: season.sort,
			path: seasonName,
			title: season.title,
			description: season.description,
			date: season.date,
			types: season.types,
			status: season.status,
			images: season.images,
			image: season.image,
			subjectIds: season.subjectIds,
			asEntry: season.asEntry,
			hostSeasonId,
			episodes: (season.episodes ?? []).map((episode) => ({
				id: runtime.makeEntityId(prefix, [name, seasonName, episode.path!]),
				sort: episode.sort,
				path: episode.path,
				extension: episode.extension,
				title: episode.title,
				kind: episode.kind,
				sourceId: episode.sourceId,
			})),
		};
	});

	return {
		id: runtime.makeEntityId(prefix, [name]),
		name,
		title: item.title,
		images: item.images,
		description: item.description,
		date: item.date,
		types: item.types,
		status: item.status,
		mergedIds,
		mergedSeasonOrder,
		mergedImageOrder,
		seasons,
	};
}

function seriesNameOf(item: LegacySeries, root: string) {
	const name = typeof item.name === 'string' && item.name ? item.name : path.basename(item.path ?? root);
	return name.normalize('NFC');
}

async function writeRoot(plan: RootPlan, content: { file: unknown; idmap: unknown }, timestamp: string) {
	const { paths } = runtime;
	const dataDir = paths.dataDirOf(plan.root);
	const backupDir = paths.backupDirOf(plan.root);
	await fs.mkdir(backupDir, { recursive: true });
	await paths.markHidden(dataDir);

	const legacyPath = plan.legacyPath!;
	const backupFile = await uniqueBackupPath(backupDir, `video.json.v1.${timestamp}.bak`);
	try {
		return await writeRootFiles(plan, content, timestamp, legacyPath, backupFile);
	} catch (error) {
		// 单库失败（含读回校验不一致）先把自己退回去，再由外层回滚此前成功的库
		await rollbackOne(plan, backupFile);
		throw error;
	}
}

async function writeRootFiles(
	plan: RootPlan,
	content: { file: unknown; idmap: unknown },
	timestamp: string,
	legacyPath: string,
	backupFile: string,
) {
	const { paths } = runtime;
	const legacyContent = await fs.readFile(legacyPath);
	await fs.writeFile(backupFile, legacyContent);

	const libraryFile = paths.libraryFileOf(plan.root);
	const tmpFile = `${libraryFile}.tmp-${randomBytes(4).toString('hex')}`;
	await fs.writeFile(tmpFile, JSON.stringify(content.file), 'utf-8');
	await fs.rename(tmpFile, libraryFile);
	await fs.writeFile(
		paths.initMarkerOf(plan.root),
		JSON.stringify({
			createdAt: new Date().toISOString(),
			version: LIBRARY_VERSION,
			migratedFrom: 'v1',
			backupFile: path.basename(backupFile),
		}),
		'utf-8',
	);

	await verifyLibraryFile(plan, libraryFile);
	await fs.writeFile(paths.idMapFileOf(plan.root), JSON.stringify(content.idmap), 'utf-8');
	await appendReport(plan);

	// 校验备份与原文件一致后才删除原文件：避免"备份写坏了、原文件也没了"
	const backupHash = sha256(await fs.readFile(backupFile));
	const legacyHash = sha256(legacyContent);
	if (backupHash !== legacyHash) {
		throw new Error(`备份 ${backupFile} 与原文件校验不一致，保留原文件并停止`);
	}
	await fs.unlink(legacyPath);
	return { plan, backupFile };
}

async function uniqueBackupPath(directory: string, fileName: string) {
	let target = path.join(directory, fileName);
	let index = 2;
	while (await exists(target)) {
		target = path.join(directory, fileName.replace(/\.bak$/, `-${index}.bak`));
		index += 1;
	}
	return target;
}

async function verifyLibraryFile(plan: RootPlan, file: string) {
	const prefix = plan.prefix!;
	const content = JSON.parse(await fs.readFile(file, 'utf-8'));
	if (content.version !== LIBRARY_VERSION || content.idPrefix !== prefix) {
		throw new Error(`${file} 读回校验失败：version / idPrefix 不正确`);
	}
	if (!Array.isArray(content.series) || content.series.length !== plan.report.series) {
		throw new Error(`${file} 读回校验失败：系列数量不一致`);
	}
	for (const series of content.series) {
		if (series.id !== runtime.makeEntityId(prefix, [series.name])) {
			throw new Error(`${file} 读回校验失败：系列 ${series.name} 的 id 不正确`);
		}
		if ('path' in series) {
			throw new Error(`${file} 读回校验失败：系列仍含绝对路径字段`);
		}
		for (const season of series.seasons ?? []) {
			if (season.id !== runtime.makeEntityId(prefix, [series.name, season.path])) {
				throw new Error(`${file} 读回校验失败：季 ${series.name}/${season.path} 的 id 不正确`);
			}
			for (const episode of season.episodes ?? []) {
				if (episode.id !== runtime.makeEntityId(prefix, [series.name, season.path, episode.path])) {
					throw new Error(
						`${file} 读回校验失败：集 ${series.name}/${season.path}/${episode.path} 的 id 不正确`,
					);
				}
			}
		}
		for (const key of series.mergedImageOrder ?? []) {
			if (!String(key).startsWith(`${prefix}/${series.name}/`)) {
				throw new Error(`${file} 读回校验失败：图序键 ${key} 不属于该系列`);
			}
		}
	}
}

function planBackupReport(plan: RootPlan, backupFile: string) {
	plan.report.backupFile = path.basename(backupFile);
}

async function rollback(written: Array<{ plan: RootPlan; backupFile: string }>) {
	for (const { plan, backupFile } of written) {
		await rollbackOne(plan, backupFile);
	}
	if (written.length) {
		process.stderr.write(`已回滚 ${written.length} 个库；再跑一次 dry-run 确认全部回到旧格式。\n`);
	}
}

async function rollbackOne(plan: RootPlan, backupFile: string) {
	const { paths } = runtime;
	await fs.rm(paths.libraryFileOf(plan.root), { force: true }).catch(() => void 0);
	await fs.rm(paths.initMarkerOf(plan.root), { force: true }).catch(() => void 0);
	await fs.rm(paths.idMapFileOf(plan.root), { force: true }).catch(() => void 0);
	const legacyPath = plan.legacyPath!;
	if (!(await exists(legacyPath)) && (await exists(backupFile))) {
		await fs.copyFile(backupFile, legacyPath);
	}
}
// endregion

// region images 阶段
async function applyImagesStage(plans: RootPlan[], options: MigrationOptions) {
	const candidates = plans.filter((plan) => plan.kind !== 'empty');
	if (!candidates.length) {
		return false;
	}
	const allowed = new Set(runtime.config.server.allowedImageExtensions.map((item: string) => item.toLowerCase()));
	const timestamp = fileTimestamp();
	const movedByRoot: Array<{ plan: RootPlan; backupFile: string }> = [];

	for (const plan of candidates) {
		const inspection = await runtime.inspectLibrary(plan.root);
		if (inspection.state !== 'v2') {
			if (!options.apply) {
				plan.report.images = { moved: 0, renamed: 0, skipped: 0 };
				continue;
			}
			throw new Error(`${plan.root} 还不是 v2，先执行 --stage data`);
		}
		const libraryFile = inspection.filePath;
		const raw = await readJson(libraryFile);
		const series = Array.isArray(raw?.series) ? (raw.series as Array<Record<string, unknown>>) : [];

		// 先备份整个库文件：图片阶段会同时改文件与引用，失败可整份回退
		if (options.apply) {
			const backupDir = runtime.paths.backupDirOf(plan.root);
			await fs.mkdir(backupDir, { recursive: true });
			const backupFile = await uniqueBackupPath(backupDir, `library.image-migrate.${timestamp}.bak.json`);
			await fs.copyFile(libraryFile, backupFile);
			movedByRoot.push({ plan, backupFile });
		}
		let moved = 0;
		let renamed = 0;
		let skipped = 0;

		for (const item of series) {
			const seriesName = String(item.name ?? '');
			const seriesDirectory = path.join(plan.root, seriesName);
			const imageDirectory = path.join(seriesDirectory, '.img');
			const refMap = new Map<string, string>();
			const entries = await fs.readdir(seriesDirectory, { withFileTypes: true }).catch(() => null);
			if (!entries) {
				skipped += 1;
				continue;
			}
			for (const entry of entries) {
				if (!entry.isFile() || entry.name.startsWith('.')) continue;
				const extension = path.extname(entry.name).toLowerCase();
				if (!allowed.has(extension)) continue;
				const source = path.join(seriesDirectory, entry.name);
				await fs.mkdir(imageDirectory, { recursive: true });
				const target = await uniqueImagePath(imageDirectory, entry.name);
				if (target !== path.join(imageDirectory, entry.name)) renamed += 1;
				await fs.rename(source, target);
				moved += 1;
				refMap.set(entry.name, `.img/${path.basename(target)}`);
			}
			// 引用改写：系列图集 + 各季图集 + 图序键（同一趟遍历）
			item.images = mapImageRefs(item.images, refMap);
			for (const season of (item.seasons as Array<Record<string, unknown>>) ?? []) {
				season.images = mapImageRefs(season.images, refMap);
			}
			item.mergedImageOrder = mapOrderKeys(item.mergedImageOrder, seriesName, refMap);
		}

		plan.report.images = { moved, renamed, skipped };
		if (!options.apply) {
			continue;
		}
		const tmpFile = `${libraryFile}.tmp-${randomBytes(4).toString('hex')}`;
		await fs.writeFile(tmpFile, JSON.stringify(raw), 'utf-8');
		await fs.rename(tmpFile, libraryFile);
		await appendReport(plan);
	}

	printImagePlan(candidates, options);
	if (!options.apply) {
		return false;
	}
	return movedByRoot.length > 0;
}

async function uniqueImagePath(directory: string, fileName: string) {
	const extension = path.extname(fileName);
	const base = path.basename(fileName, extension);
	let target = path.join(directory, fileName);
	let index = 2;
	while (await exists(target)) {
		target = path.join(directory, `${base}-${index}${extension}`);
		index += 1;
	}
	return target;
}

function mapImageRefs(value: unknown, refMap: Map<string, string>) {
	if (!Array.isArray(value)) return value;
	return value.map((item) => {
		if (!item || typeof item !== 'object') return item;
		const reference = (item as { path?: unknown }).path;
		if (typeof reference !== 'string') return item;
		const next = refMap.get(reference) ?? refMap.get(path.basename(reference)) ?? reference;
		if (next === reference) return item;
		return { ...(item as Record<string, unknown>), path: next };
	});
}

function mapOrderKeys(value: unknown, seriesName: string, refMap: Map<string, string>) {
	if (!Array.isArray(value)) return value;
	return value.map((key) => {
		if (typeof key !== 'string') return key;
		const marker = `/${seriesName}/`;
		const index = key.indexOf(marker);
		if (index === -1) return key;
		const head = key.slice(0, index + marker.length);
		const reference = key.slice(index + marker.length);
		const next = refMap.get(reference);
		return next ? `${head}${next}` : key;
	});
}
// endregion

// region 输出
function printPlan(plans: RootPlan[], options: MigrationOptions) {
	if (options.json) {
		return;
	}
	process.stdout.write('根目录\t类型\t前缀\t系列\t季\t集\n');
	for (const plan of plans) {
		process.stdout.write(
			`${plan.root}\t${plan.kind}\t${plan.prefix ?? '-'}\t${plan.report.series}\t${plan.report.seasons}\t${plan.report.episodes}\n`,
		);
	}
	process.stdout.write(options.apply ? '开始写入…\n' : '（dry-run，未写盘）\n');
}

function printApplied(plans: RootPlan[], options: MigrationOptions) {
	if (options.json) {
		process.stdout.write(`${JSON.stringify({ applied: true, roots: plans.map((plan) => plan.report) })}\n`);
		return;
	}
	for (const plan of plans) {
		if (plan.kind !== 'v1') continue;
		const dropped = plan.report.dropped.length;
		process.stdout.write(
			`库 ${plan.root}：v1 → v2，prefix=${plan.prefix}，丢弃无法映射的引用 ${dropped} 条，备份 ${plan.report.backupFile ?? '-'}\n`,
		);
	}
	process.stdout.write('完成。启动服务前确认不再有根 .video.json，并运行 library status 复核。\n');
}

function printImagePlan(plans: RootPlan[], options: MigrationOptions) {
	if (options.json) {
		return;
	}
	for (const plan of plans) {
		const images = plan.report.images;
		if (!images) continue;
		process.stdout.write(
			`库 ${plan.root}：图片移动 ${images.moved}、重命名 ${images.renamed}、跳过 ${images.skipped}${
				options.apply ? '（已写入）' : '（dry-run）'
			}\n`,
		);
	}
}
// endregion

// region 停机检测、锁与工具
async function assertServiceStopped(options: MigrationOptions) {
	if (options.skipStopCheck) {
		return;
	}
	try {
		const { request } = await import('../server/cli/manager/client');
		const result = await request('status', undefined, []);
		const running = (result.services ?? []).filter(
			(service: { state?: string }) => service.state === 'running' || service.state === 'starting',
		);
		if (running.length) {
			throw new Error('服务正在运行，先执行 pnpm server cli stop');
		}
	} catch (error) {
		if (error instanceof Error && error.message.includes('服务正在运行')) {
			throw error;
		}
		// 没有 manager 端点属于停止状态，继续做端口探测
	}

	const port = runtime.config.server.port;
	const reachable = await probePort(port);
	if (reachable) {
		throw new Error(`端口 ${port} 仍可连接，服务可能还在运行，先执行 pnpm server cli stop`);
	}
}

function probePort(port: number) {
	return new Promise<boolean>((resolve) => {
		const socket = net.connect({ host: '127.0.0.1', port });
		const finish = (reachable: boolean) => {
			socket.destroy();
			resolve(reachable);
		};
		socket.setTimeout(800);
		socket.once('connect', () => finish(true));
		socket.once('timeout', () => finish(false));
		socket.once('error', () => finish(false));
	});
}

async function writeLock(root: string) {
	const file = runtime.paths.lockFileOf(root);
	await fs.mkdir(path.dirname(file), { recursive: true });
	let existing: { hostname?: string; startedAt?: string; pid?: number } | null = null;
	try {
		existing = JSON.parse(await fs.readFile(file, 'utf-8'));
	} catch {
		existing = null;
	}
	if (existing && isLockActive(existing)) {
		throw new Error(
			`${root} 存在未释放的迁移锁（${existing.startedAt}），确认没有其它迁移在跑后删除 .data/library.lock`,
		);
	}
	await fs.writeFile(
		file,
		JSON.stringify({
			pid: process.pid,
			hostname: machineHostname(),
			startedAt: new Date().toISOString(),
			command: 'migrate-library',
		}),
		'utf-8',
	);
}

function isLockActive(lock: { hostname?: string; startedAt?: string; pid?: number }) {
	if (lock.hostname && lock.hostname !== machineHostname()) {
		return false;
	}
	if (!lock.startedAt || Date.now() - new Date(lock.startedAt).getTime() > LOCK_STALE_MS) {
		return false;
	}
	if (!lock.pid) {
		return true;
	}
	try {
		process.kill(lock.pid, 0);
		return true;
	} catch {
		return false;
	}
}

async function appendReport(plan: RootPlan) {
	const file = path.join(runtime.paths.dataDirOf(plan.root), runtime.paths.MIGRATION_REPORT_NAME);
	let list: unknown[] = [];
	try {
		const raw = JSON.parse(await fs.readFile(file, 'utf-8'));
		list = Array.isArray(raw) ? raw : [raw];
	} catch {
		list = [];
	}
	list.push({ ...plan.report, generatedAt: new Date().toISOString() });
	await fs.writeFile(file, JSON.stringify(list, null, 2), 'utf-8');
}

async function readJson(file: string) {
	return JSON.parse(await fs.readFile(file, 'utf-8'));
}

async function exists(file: string) {
	return await fs.access(file).then(
		() => true,
		() => false,
	);
}

function sha256(content: Buffer) {
	return createHash('sha256').update(content).digest('hex');
}

/** 文件名安全时间戳：Windows 不允许冒号 */
export function fileTimestamp(date = new Date()) {
	const pad = (value: number) => String(value).padStart(2, '0');
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}-${pad(
		date.getMinutes(),
	)}-${pad(date.getSeconds())}`;
}
// endregion

// region CLI
const entry = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : '';
if (entry && import.meta.url === entry) {
	const { values } = parseArgs({
		options: {
			root: { type: 'string' },
			stage: { type: 'string', default: 'all' },
			'dry-run': { type: 'boolean', default: false },
			apply: { type: 'boolean', default: false },
			yes: { type: 'boolean', default: false },
			'skip-empty': { type: 'boolean', default: false },
			json: { type: 'boolean', default: false },
			'data-dir': { type: 'string' },
		},
	});
	const stage = values.stage as MigrationStage;
	if (!['data', 'images', 'all'].includes(stage)) {
		process.stderr.write('--stage 只能是 data / images / all\n');
		process.exit(1);
	}
	runMigration({
		root: values.root,
		stage,
		apply: values.apply === true,
		yes: values.yes === true,
		skipEmpty: values['skip-empty'] === true,
		json: values.json === true,
		dataDir: values['data-dir'],
	}).catch((error) => {
		process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
		process.exit(2);
	});
}
// endregion
