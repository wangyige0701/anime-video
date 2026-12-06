import fs from 'node:fs/promises';
import { type Command } from 'commander';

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

			if (options.json) {
				process.stdout.write(`${JSON.stringify({ roots: entries, conflicts })}\n`);
			} else if (!entries.length) {
				process.stdout.write('未配置根目录。\n');
			} else {
				process.stdout.write(
					'根目录\t存在\t数据目录\t库文件\t版本\t前缀\t配置系列\t磁盘系列\t仅配置有\t仅磁盘有\n',
				);
				for (const entry of entries) {
					process.stdout.write(
						`${entry.root}\t${entry.exists ? '是' : '否'}\t${entry.fileLocation === 'none' ? '无' : '.data'}\t${
							entry.fileLocation
						}\t${entry.version ? `v${entry.version}` : '-'}\t${entry.idPrefix ?? '-'}\t${
							entry.seriesCount ?? '-'
						}\t${entry.diskSeries ?? '-'}\t${entry.onlyConfigured ?? '-'}\t${entry.onlyDisk ?? '-'}\n`,
					);
				}
			}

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

			if (!problems.length) {
				process.stdout.write('全部库均为 v2，前缀互不重复。\n');
				return;
			}
			if (options.verify) {
				throw new Error(`范围核对未通过：\n- ${problems.join('\n- ')}`);
			}
			process.stdout.write(`\n告警：\n- ${problems.join('\n- ')}\n`);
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
	const empty = { diskSeries: undefined, onlyConfigured: undefined, onlyDisk: undefined };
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
		return { diskSeries: diskNames.size, onlyConfigured: undefined, onlyDisk: undefined };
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
		return { diskSeries: diskNames.size, onlyConfigured: undefined, onlyDisk: undefined };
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
