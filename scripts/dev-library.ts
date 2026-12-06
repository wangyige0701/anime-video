/**
 * 开发脚手架：在临时目录里造一个片库，供联调、扫描与迁移演练使用。
 *
 * 目的只有一个——**整轮开发不碰真实片库**：默认 dev 态的片库白名单指向用户的真实目录，
 * 一旦扫描就会写坏库文件。本脚本只写传入的 root，且 root 必须位于仓库内或系统临时目录。
 *
 * 用法（tsx 的 cwd 是 server，所以路径一律写绝对路径）：
 *   pnpm --filter server exec tsx ../scripts/dev-library.ts --root E:/Projects/anime-video/.workbuddy/tmp/library
 *   pnpm --filter server exec tsx ../scripts/dev-library.ts --root <root> --legacy    # 造 v1 旧库，演练迁移
 *   pnpm --filter server exec tsx ../scripts/dev-library.ts --root <root> --reset
 *
 * `--reset` 只删本脚本创建过的内容（写 `.dev-library` 标记，没有标记直接拒绝），
 * 避免把命令写错时删掉用户自己的目录。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const MARKER = '.dev-library';
const LIBRARY_VERSION = 2;
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const { values } = parseArgs({
	options: {
		root: { type: 'string' },
		legacy: { type: 'boolean', default: false },
		reset: { type: 'boolean', default: false },
		'merge-with': { type: 'string' },
	},
});

const mergeWithArgument = values['merge-with'];
const root = values.root ? path.resolve(values.root) : '';
if (!root) {
	usage('缺少 --root <路径>');
}
if (!isInside(root, repoRoot) && !isInside(root, path.resolve(process.env.TEMP ?? process.env.TMPDIR ?? '/tmp'))) {
	usage(`root 必须位于仓库内或系统临时目录：${root}`);
}

const legacyFileName = (process.env.SERVER_VIDEO_CONFIG_PREFIX ?? '') + (process.env.SERVER_DATA_FILE ?? '.video.json');
const seriesNames = ['测试系列 A', '测试系列 B', '测试系列 C'];
// v2：图片在 `<系列>/.img/`，引用写 `.img/x.png`；扫描不会自动登记，引用由库文件显式写入。
// v1：图片在系列根目录，引用是裸文件名——迁移脚本必须按真实旧格式演练，否则测不到搬图逻辑。
const imageNames = ['cover.png', 'poster.png'];
const imageRefs = imageNames.map((name) => `.img/${name}`);
const legacyImageRefs = imageNames.slice();
const seasonNames = ['第 1 季', '第 2 季'];
const episodeNames = ['01.mkv', '02.mkv', '03.mkv'];

if (values.reset) {
	await reset();
	process.stdout.write(`已清理 ${root}\n`);
} else {
	await create();
	process.stdout.write(
		`已创建 ${root}${values.legacy ? '（旧格式 v1，用于迁移演练）' : '（v2）'}${
			mergeWithArgument ? `，并与 ${path.resolve(mergeWithArgument)} 建立跨库合并` : ''
		}\n`,
	);
}

function usage(message: string): never {
	process.stderr.write(
		`${message}\n用法：tsx scripts/dev-library.ts --root <路径> [--legacy] [--reset] [--merge-with <另一 root>]\n`,
	);
	process.exit(1);
}

function isInside(target: string, parent: string) {
	const relative = path.relative(parent, target);
	return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function md5(value: string) {
	return createHash('md5').update(value).digest('hex');
}

/** 运行时 v2 规则：md5(前缀 + "/" + 库内相对路径) */
function entityId(prefix: string, segments: string[]) {
	return md5(`${prefix}/${segments.join('/').normalize('NFC')}`);
}

/** 旧格式 v1 规则：绝对路径 md5（只在本脚本里用，运行时已不支持） */
function legacyId(absolutePath: string) {
	return md5(absolutePath);
}

async function reset() {
	let marked = false;
	try {
		await fs.access(path.join(root, MARKER));
		marked = true;
	} catch {
		// 没有标记，说明不是本脚本创建的目录
	}
	if (!marked) {
		usage(`拒绝删除 ${root}：缺少 ${MARKER} 标记，可能不是本脚本创建的目录`);
	}
	await fs.rm(root, { recursive: true, force: true });
}

async function create() {
	if (values.legacy) {
		const legacyPath = path.join(root, legacyFileName);
		try {
			await fs.access(legacyPath);
			usage(`${legacyPath} 已存在，先删掉或换一个 root`);
		} catch {
			// 不存在才继续
		}
	}

	await fs.mkdir(root, { recursive: true });
	await fs.writeFile(path.join(root, MARKER), new Date().toISOString(), 'utf-8');

	for (const seriesName of seriesNames) {
		const seriesDir = path.join(root, seriesName);
		await fs.mkdir(seriesDir, { recursive: true });
		if (values.legacy) {
			// 真实 v1 形态：图片直接放在系列目录下
			for (const image of imageNames) {
				await fs.writeFile(path.join(seriesDir, image), '');
			}
		} else {
			await fs.mkdir(path.join(seriesDir, '.img'), { recursive: true });
			for (const image of imageRefs) {
				await fs.writeFile(path.join(seriesDir, image), '');
			}
		}
		for (const seasonName of seasonNames) {
			const seasonDir = path.join(seriesDir, seasonName);
			await fs.mkdir(seasonDir, { recursive: true });
			for (const episode of episodeNames) {
				// 0 字节视频足够覆盖扫描、排序与播放器报错路径。
				await fs.writeFile(path.join(seasonDir, episode), '');
			}
		}
	}

	if (values.legacy) {
		await writeLegacyLibrary();
		return;
	}
	await writeLibrary();
}

async function writeLibrary() {
	const prefix = randomBytes(6).toString('hex');
	const series = seriesNames.map((seriesName) => ({
		id: entityId(prefix, [seriesName]),
		name: seriesName,
		title: seriesName,
		images: imageRefs.map((image, index) => ({ path: image, sort: index + 1 })),
		date: [] as number[],
		types: [] as number[],
		status: 0,
		description: '',
		mergedIds: [] as string[],
		mergedSeasonOrder: [] as string[],
		mergedImageOrder: [] as string[],
		seasons: seasonNames.map((seasonName, index) => ({
			id: entityId(prefix, [seriesName, seasonName]),
			sort: index + 1,
			path: seasonName,
			title: seasonName,
			episodes: episodeNames.map((episodeName, episodeIndex) => ({
				id: entityId(prefix, [seriesName, seasonName, episodeName]),
				sort: episodeIndex + 1,
				path: episodeName,
				extension: path.extname(episodeName),
				title: path.basename(episodeName, path.extname(episodeName)),
				kind: 'main',
			})),
		})),
	}));

	if (mergeWithArgument) {
		const other = path.resolve(mergeWithArgument);
		const otherSeries = await readFirstSeries(other);
		if (otherSeries) {
			// 跨库合并：mergedIds 允许指向另一个库的系列，用于验证全局 id 映射。
			series[0]!.mergedIds.push(otherSeries.id);
		} else {
			process.stderr.write(`与 ${other} 建立合并失败：未读到该库的系列\n`);
		}
	}

	await fs.mkdir(path.join(root, '.data'), { recursive: true });
	await fs.writeFile(
		path.join(root, '.data', 'library.json'),
		JSON.stringify({ version: LIBRARY_VERSION, idPrefix: prefix, series }),
		'utf-8',
	);
	await fs.writeFile(
		path.join(root, '.data', '.initialized'),
		JSON.stringify({ createdAt: new Date().toISOString(), version: LIBRARY_VERSION }),
		'utf-8',
	);
}

async function writeLegacyLibrary() {
	const series = seriesNames.map((seriesName) => {
		const seriesDir = path.join(root, seriesName);
		return {
			id: legacyId(seriesDir),
			path: seriesDir,
			name: seriesName,
			title: seriesName,
			images: legacyImageRefs.map((image, index) => ({ path: image, sort: index + 1 })),
			date: [] as number[],
			types: [] as number[],
			status: 0,
			description: '',
			mergedIds: [] as string[],
			mergedSeasonOrder: [] as string[],
			mergedImageOrder: [] as string[],
			seasons: seasonNames.map((seasonName, index) => {
				const seasonDir = path.join(seriesDir, seasonName);
				return {
					id: legacyId(seasonDir),
					sort: index + 1,
					path: seasonName,
					title: seasonName,
					episodes: episodeNames.map((episodeName, episodeIndex) => {
						const episodePath = path.join(seasonDir, episodeName);
						return {
							id: legacyId(episodePath),
							sort: episodeIndex + 1,
							path: episodeName,
							extension: path.extname(episodeName),
							title: path.basename(episodeName, path.extname(episodeName)),
							kind: 'main',
						};
					}),
				};
			}),
		};
	});

	if (mergeWithArgument) {
		const other = path.resolve(mergeWithArgument);
		const otherSeries = await readFirstSeries(other);
		if (otherSeries) {
			series[0]!.mergedIds.push(otherSeries.id);
			// v1 的图序是**跨系列混排的绝对路径**：迁移必须把成员图片也编码成
			// `prefix/成员系列/x.png`，只按主系列目录算会丢掉成员那几条。
			series[0]!.mergedImageOrder = [
				path.join(root, seriesNames[0]!, imageNames[0]!),
				path.join(other, otherSeries.name, imageNames[0]!),
			];
		}
	}

	await fs.writeFile(path.join(root, legacyFileName), JSON.stringify(series), 'utf-8');
}

/** 读另一个 root 的第一个系列（id + 目录名），v1/v2 都支持 */
async function readFirstSeries(otherRoot: string): Promise<{ id: string; name: string } | undefined> {
	const read = async (file: string) => {
		try {
			return JSON.parse(await fs.readFile(file, 'utf-8'));
		} catch {
			return undefined;
		}
	};
	const v2 = await read(path.join(otherRoot, '.data', 'library.json'));
	const first = Array.isArray(v2?.series) ? v2.series[0] : undefined;
	if (typeof first?.id === 'string' && typeof first?.name === 'string') {
		return { id: first.id, name: first.name };
	}
	const v1 = await read(path.join(otherRoot, legacyFileName));
	const legacy = Array.isArray(v1) ? v1[0] : undefined;
	if (typeof legacy?.id === 'string') {
		return { id: legacy.id, name: path.basename(String(legacy.path ?? '')) };
	}
	return undefined;
}
