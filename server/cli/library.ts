import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { type Command } from 'commander';
import { DATA_DIR_NAME } from '~shared/library-dirs';

type PathsModule = typeof import('~server/src/library/paths');
type LibraryModule = typeof import('~server/data/library');

/**
 * 库诊断命令。
 *
 * 只读：不加载库、不触发扫描、不写任何文件（`reset-prefix` 除外）。真正的迁移是
 * `scripts/migrate-library.ts` 的一次性脚本，这里不提供迁移入口。
 *
 * 所有依赖都延迟导入：`server/data/*` 与 `src/library/paths.ts` 在模块顶层读
 * `__APP_CONFIG__`，而 ESM 静态导入会被提升到 `cli.ts` 注入配置之前。
 */
export function addLibraryCommands(program: Command) {
	const command = program.command('library').description('查看库文件状态与迁移范围');

	command
		.command('status')
		.description('列出每个库的版本、前缀、系列数与冲突标记')
		.option('--json', '以 JSON 输出')
		.action(async (options: { json?: boolean }) => {
			const rows = await inspectRoots();
			const conflicts = findPrefixConflicts(rows);
			if (options.json) {
				process.stdout.write(`${JSON.stringify({ roots: rows, conflicts })}\n`);
				return;
			}
			if (!rows.length) {
				process.stdout.write('未配置根目录。\n');
				return;
			}
			process.stdout.write('根目录\t版本\t前缀\t系列\t状态\n');
			for (const row of rows) {
				const conflict = conflicts.find((item) => item.roots.includes(row.root));
				const state = conflict ? `冲突（前缀 ${conflict.prefix}）` : describeState(row.state, row.message);
				process.stdout.write(
					`${row.root}\t${row.version ? `v${row.version}` : '-'}\t${row.idPrefix ?? '-'}\t${
						row.seriesCount ?? '-'
					}\t${state}\n`,
				);
			}
			if (conflicts.length) {
				process.stdout.write(
					`\n前缀重复：${conflicts.map((item) => `${item.prefix}（${item.roots.join(' / ')}）`).join('；')}\n用 library reset-prefix --root <副本路径> 修复。\n`,
				);
			}
		});

	command
		.command('scope')
		.description('核对迁移范围：白名单 vs 磁盘实际内容')
		.option('--json', '以 JSON 输出')
		.option('--verify', '要求全部为 v2 且前缀不重复')
		.action(async (options: { json?: boolean; verify?: boolean }) => {
			const rows = await inspectRoots();
			const conflicts = findPrefixConflicts(rows);
			const entries = await Promise.all(
				rows.map(async (row) => ({ ...row, ...(await countDiskSeries(row.root, row.state)) })),
			);
			const problems = collectScopeProblems(entries, conflicts);

			if (options.json) {
				// JSON 与人类可读结论不能混在一个 stdout 里，否则 `--json` 无法直接解析
				process.stdout.write(`${JSON.stringify({ roots: entries, conflicts, ok: !problems.length })}\n`);
				return;
			}
			if (!entries.length) {
				process.stdout.write('未配置根目录。\n');
			} else {
				process.stdout.write(
					'根目录\t存在\t数据目录\t库文件\t版本\t前缀\t配置系列\t磁盘系列\t仅配置有\t仅磁盘有\n',
				);
				for (const entry of entries) {
					process.stdout.write(
						`${entry.root}\t${entry.exists ? '是' : '否'}\t${entry.fileLocation === 'none' ? '无' : DATA_DIR_NAME}\t${
							entry.fileLocation
						}\t${entry.version ? `v${entry.version}` : '-'}\t${entry.idPrefix ?? '-'}\t${
							entry.seriesCount ?? '-'
						}\t${entry.diskSeries ?? '-'}\t${entry.onlyConfigured ?? '-'}\t${entry.onlyDisk ?? '-'}\n`,
					);
				}
			}

			if (!problems.length) {
				process.stdout.write('全部库均为 v2，前缀互不重复。\n');
				return;
			}
			if (options.verify) {
				throw new Error(`范围核对未通过：\n- ${problems.join('\n- ')}`);
			}
			process.stdout.write(`\n告警：\n- ${problems.join('\n- ')}\n`);
		});

	command
		.command('reset-prefix')
		.description('为整库副本重新生成前缀并重算全部 id（默认 dry-run）')
		.requiredOption('--root <path>', '要修复的库根目录')
		.option('--apply', '真正写入（必须同时给出 --yes）')
		.option('--yes', '确认执行：会改写库文件并断开跨库引用')
		.option('--json', '以 JSON 输出')
		.action(async (options: { root: string; apply?: boolean; yes?: boolean; json?: boolean }) => {
			const result = await resetPrefix(options);
			if (options.json) {
				process.stdout.write(`${JSON.stringify(result)}\n`);
			}
		});

	command.action(() => {
		command.outputHelp();
	});
}

interface RootRow {
	root: string;
	exists: boolean;
	state: string;
	message?: string;
	fileLocation: string;
	version?: number;
	idPrefix?: string;
	seriesCount?: number;
	legacySeriesCount?: number;
}

async function getPaths(): Promise<PathsModule> {
	return await import('~server/src/library/paths');
}

async function getLibrary(): Promise<LibraryModule> {
	return await import('~server/data/library');
}

async function getConfiguredRoots() {
	const { Common } = await import('~server/data/common');
	return await Common.getDirectories();
}

async function inspectRoots(): Promise<RootRow[]> {
	const [{ inspectLibrary }, roots] = await Promise.all([getLibrary(), getConfiguredRoots()]);
	const inspections = await Promise.all(roots.map((root) => inspectLibrary(root)));
	return inspections.map((inspection) => ({
		root: inspection.root,
		exists: inspection.exists,
		state: inspection.state,
		message: inspection.message,
		fileLocation: inspection.fileLocation,
		version: inspection.version,
		idPrefix: inspection.idPrefix,
		seriesCount: inspection.seriesCount,
		legacySeriesCount: inspection.legacySeriesCount,
	}));
}

function findPrefixConflicts(rows: RootRow[]) {
	const groups = new Map<string, string[]>();
	for (const row of rows) {
		if (row.state !== 'v2' || !row.idPrefix) {
			continue;
		}
		const group = groups.get(row.idPrefix) ?? [];
		group.push(row.root);
		groups.set(row.idPrefix, group);
	}
	return [...groups.entries()].filter(([, roots]) => roots.length > 1).map(([prefix, roots]) => ({ prefix, roots }));
}

/** 磁盘系列目录与配置系列的差异（v1 只报磁盘数，不解读旧格式内容） */
async function countDiskSeries(root: string, state: string) {
	const empty = { diskSeries: void 0, onlyConfigured: void 0, onlyDisk: void 0 };
	if (!root) {
		return empty;
	}
	let diskNames: Set<string>;
	try {
		const entries = await fs.readdir(root, { withFileTypes: true });
		diskNames = new Set(
			entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith('.')).map((entry) => entry.name),
		);
	} catch {
		return empty;
	}
	if (state !== 'v2') {
		return { diskSeries: diskNames.size, onlyConfigured: void 0, onlyDisk: void 0 };
	}
	try {
		const { libraryFileOf } = await getPaths();
		const raw = JSON.parse(await fs.readFile(libraryFileOf(root), 'utf-8'));
		const series = (Array.isArray(raw?.series) ? raw.series : []) as Array<{ name?: unknown }>;
		const configured = new Set<string>();
		for (const item of series) {
			if (typeof item?.name === 'string' && item.name) {
				configured.add(item.name);
			}
		}
		return {
			diskSeries: diskNames.size,
			onlyConfigured: [...configured].filter((name) => !diskNames.has(name)).length,
			onlyDisk: [...diskNames].filter((name) => !configured.has(name)).length,
		};
	} catch {
		return { diskSeries: diskNames.size, onlyConfigured: void 0, onlyDisk: void 0 };
	}
}

function describeState(state: string, message?: string) {
	switch (state) {
		case 'v2':
			return '正常（v2）';
		case 'new':
			return '空库（首次加载时生成）';
		case 'needs-migration':
			return '旧格式，需一次性迁移脚本';
		case 'conflict':
			return '两代库文件并存';
		case 'damaged':
			return `损坏：${message ?? '缺库文件'}`;
		case 'unsupported-version':
			return '版本高于程序支持值，需升级程序';
		case 'invalid':
			return `不可用：${message ?? '内容非法'}`;
		case 'missing':
			return '根目录不存在';
		default:
			return state;
	}
}

function collectScopeProblems(entries: RootRow[], conflicts: Array<{ prefix: string }>) {
	const problems: string[] = [];
	for (const entry of entries) {
		if (!entry.exists) {
			problems.push(`${entry.root} 不存在`);
			continue;
		}
		if (entry.state !== 'v2') {
			problems.push(`${entry.root}：${describeState(entry.state, entry.message)}`);
		}
	}
	if (conflicts.length) {
		problems.push(`前缀重复：${conflicts.map((item) => item.prefix).join(', ')}`);
	}
	return problems;
}

interface ResetPrefixResult {
	root: string;
	oldPrefix: string;
	newPrefix: string;
	applied: boolean;
	series: number;
	seasons: number;
	episodes: number;
	dropped: number;
	backupFile?: string;
}

/**
 * 整库副本的前缀修复（复制片库后的必备操作）。
 *
 * 复制整库会得到两份同前缀的库，`loadAll` 判定前缀冲突后**两个库都不索引**——
 * 不猜哪个是正本。这里给副本换一个新前缀，并按新前缀重算全部 id：
 *
 * 1. 备份库文件（`.data/backup/`），失败可整份还原；
 * 2. 新前缀避开**全部已配置根目录**的前缀，不只当前这个；
 * 3. 重算系列/季/集的 id，同步改写 `mergedImageOrder` 的键前缀；
 * 4. **丢弃指向库外的引用**（`mergedIds` / `mergedSeasonOrder` / `hostSeasonId`）：
 *    副本与原库的合并关系本来就该断开，留着只会在扫描时被当成悬空值清掉；
 * 5. 产出 `.data/idmap.json`，浏览器里的历史/收藏可按旧 id 找回。
 *
 * 默认 dry-run；`--apply --yes` 才写入，并要求服务已停止（运行中的服务持有内存快照，
 * 下一次写盘会把旧前缀写回去）。
 */
async function resetPrefix(options: {
	root: string;
	apply?: boolean;
	yes?: boolean;
	json?: boolean;
}): Promise<ResetPrefixResult> {
	const root = path.resolve(options.root);
	const [{ inspectLibrary }, { createIdPrefix }, { resetPrefixContent }, paths] = await Promise.all([
		getLibrary(),
		getIds(),
		import('~server/src/library/reset-prefix'),
		getPaths(),
	]);

	const inspection = await inspectLibrary(root);
	if (inspection.state !== 'v2' || !inspection.idPrefix) {
		throw new Error(`${root} 不是可用的 v2 库（当前：${describeState(inspection.state, inspection.message)}）`);
	}
	const oldPrefix = inspection.idPrefix;
	const raw = JSON.parse(await fs.readFile(inspection.filePath, 'utf-8'));

	// 新前缀要避开**全部已配置根目录**的现有前缀：只避开自己所在的库，仍可能撞上别的库
	const otherPrefixes = new Set<string>();
	for (const configured of await getConfiguredRoots()) {
		const other = await inspectLibrary(configured).catch(() => null);
		if (other?.idPrefix) {
			otherPrefixes.add(other.idPrefix);
		}
	}
	const newPrefix = createIdPrefix(otherPrefixes);
	const converted = resetPrefixContent(raw, newPrefix);
	const result: ResetPrefixResult = {
		root,
		oldPrefix,
		newPrefix,
		applied: false,
		series: converted.series,
		seasons: converted.seasons,
		episodes: converted.episodes,
		dropped: converted.dropped,
	};

	if (!options.json) {
		process.stdout.write(
			`库 ${root}：前缀 ${oldPrefix} → ${newPrefix}，系列 ${result.series}、季 ${result.seasons}、集 ${result.episodes}，丢弃库外引用 ${result.dropped} 条\n`,
		);
	}
	if (!options.apply) {
		if (!options.json) {
			process.stdout.write('（dry-run，未写盘；确认后加 --apply --yes）\n');
		}
		return result;
	}
	if (!options.yes) {
		throw new Error('--apply 需要同时给出 --yes（会改写库文件并断开跨库引用）');
	}
	await assertServiceStopped();

	const backupDir = paths.backupDirOf(root);
	await fs.mkdir(backupDir, { recursive: true });
	const backupFile = path.join(backupDir, `library.reset-prefix.${resetTimestamp()}.bak.json`);
	await fs.copyFile(paths.libraryFileOf(root), backupFile);

	const tmpFile = `${inspection.filePath}.tmp-${Date.now().toString(36)}`;
	await fs.writeFile(tmpFile, JSON.stringify(converted.file), 'utf-8');
	await fs.rename(tmpFile, inspection.filePath);
	await fs.writeFile(paths.idMapFileOf(root), JSON.stringify(converted.idmap), 'utf-8');

	result.applied = true;
	result.backupFile = path.relative(root, backupFile);
	if (!options.json) {
		process.stdout.write(`已写入；备份 ${backupFile}\n运行 library status 复核，并重启服务。\n`);
	}
	return result;
}

/** 写入前确认服务已停：运行中的服务持有内存快照，会把旧前缀写回去 */
async function assertServiceStopped() {
	const { request } = await import('~server/cli/manager/client');
	let running = false;
	try {
		const result = await request('status', void 0, []);
		running = (result.services ?? []).some(
			(service: { state?: string }) => service.state === 'running' || service.state === 'starting',
		);
	} catch {
		// 没有 manager 端点时退回端口探测
	}
	if (running) {
		throw new Error('服务正在运行，先执行 pnpm server cli stop');
	}
	const port = __APP_CONFIG__.server.port;
	const reachable = await new Promise<boolean>((resolve) => {
		const socket = net.connect({ host: '127.0.0.1', port });
		const finish = (value: boolean) => {
			socket.destroy();
			resolve(value);
		};
		socket.setTimeout(800);
		socket.once('connect', () => finish(true));
		socket.once('timeout', () => finish(false));
		socket.once('error', () => finish(false));
	});
	if (reachable) {
		throw new Error(`端口 ${port} 仍可连接，服务可能还在运行，先执行 pnpm server cli stop`);
	}
}

function resetTimestamp(date = new Date()) {
	const pad = (value: number) => String(value).padStart(2, '0');
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}-${pad(
		date.getMinutes(),
	)}-${pad(date.getSeconds())}`;
}

async function getIds(): Promise<typeof import('~server/data/library/ids')> {
	return await import('~server/data/library/ids');
}
