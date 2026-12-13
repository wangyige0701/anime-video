import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { IMAGE_DIR_NAME } from '~shared/library-dirs';
import type { ImagePruneItem, ImagePruneJob, ImagePruneScan } from '~types/videos';
import { Series, isImageReference } from '~server/data/series';

/**
 * 零引用图片的扫描与清理。
 *
 * 「零引用」= `.img/` 里的文件既没被系列图集引用，也没被本系列任何一季的图集引用。
 * 判断只依据当前数据，不猜用户的意图：**被引用就绝不动**，没引用才可能进清理列表。
 *
 * 三条安全边界：
 *
 * 1. **只删 `.img/` 的直接子文件**：文件名来自 `Series.getImageLibrary()`（它已经过滤了
 *    点开头的临时文件、非图片扩展名与子目录），删除前再走一次 `isImageReference()`，
 *    并把真实路径与系列目录做前缀复核——接口不接受客户端给的任意路径。
 *    另外要求 `.img` 本身是**真实目录**（`lstat` 不是链接）：它一旦被换成指向另一个
 *    系列或库外的 Junction/符号链接，`getImageLibrary()` 列出来的就是别人的文件，
 *    而按路径前缀是看不出来的。
 * 2. **删除前重新取一次引用关系**：扫描到确认之间用户可能刚好把这张图绑进图集，
 *    按扫描时的结论删就等于删掉一张正在用的图。逐项复核，被引用的一律跳过并记为失败原因。
 * 3. **十分钟内新建的文件不动**：上传/同步是「先落文件、再写图集」两步，中间有一个很短的
 *    空窗；同样地，用户刚拷进 `.img` 还没绑定。这类文件照常列出来（标 `protected`），
 *    但不参与删除。
 */

/** 新建文件保护窗口：上传落盘到图集写入之间的空窗 */
const PROTECT_MS = 10 * 60 * 1000;

/** 清理任务在内存里保留多久；到点后前端再查就是 404，重新扫一次即可 */
const JOB_TTL_MS = 30 * 60 * 1000;

/**
 * `.img` 是否仍是一个真实目录（而不是指向别处的链接）。
 *
 * 删除前的边界不能只比字符串：`getImageLibrary()` 枚举的是目录**内容**，`.img` 一旦被
 * 换成指向另一个系列或库外的 Junction/符号链接（同步工具误建、用户手工换过），
 * 列出来的就是**别人的**文件，而拼出来的路径仍然以「本系列目录/.img」开头。
 * `lstat` 不跟随链接，能把这种情况直接挡掉；目录不存在也返回 false，调用方在此之前
 * 已经按「文件不存在」处理过，不会被误报成越界。
 */
export async function hasRealImageDirectory(directory: string): Promise<boolean> {
	try {
		const stats = await fs.lstat(path.join(directory, IMAGE_DIR_NAME));
		return stats.isDirectory() && !stats.isSymbolicLink();
	} catch {
		return false;
	}
}

interface ScanEntry extends ImagePruneItem {
	/** 绝对路径，只在服务端使用 */
	absolute: string;
}

interface JobStore {
	id: string;
	state: ImagePruneJob['state'];
	total: number;
	done: number;
	/** 已删项必须带 `seriesId`：不同系列可以有同名文件（都叫 `.img/cover.jpg`） */
	deleted: Array<{ seriesId: string; name: string }>;
	failed: Array<{ seriesId: string; name: string; message: string }>;
	startedAt: number;
	finishedAt: number | null;
}

const jobs = new Map<string, JobStore>();

/** 清掉过期任务：没有它，长跑的服务会把每次清理的结果一直留在内存里 */
function dropExpiredJobs(now = Date.now()) {
	for (const [id, job] of jobs) {
		const end = job.finishedAt ?? job.startedAt;
		if (now - end > JOB_TTL_MS) {
			jobs.delete(id);
		}
	}
}

/**
 * 扫描零引用图片。
 *
 * 只读：不删、不改数据，供设置页先看清楚「有什么、占多大」再决定。
 * 被合并的成员系列不单独展示（首页看不到它们），但它们 `.img` 里的文件照样算——
 * 成员系列的图片可能仍被合并组引用，`getImageLibrary()` 会自己标出 `usedBySeries`。
 */
export async function scanUnusedImages(): Promise<ImagePruneScan> {
	const all = await Series.getAllSeries();
	const now = Date.now();
	const entries: ScanEntry[] = [];
	let total = 0;
	let referenced = 0;
	let unusedBytes = 0;

	for (const series of all) {
		const library = await series.getImageLibrary();
		total += library.length;
		const directory = series.getDirectory();
		// 属性代理是异步的（Entity.field），系列名取一次给整轮用
		const [seriesId, title] = await Promise.all([series.id, series.title]);
		const displayTitle = title || series.getSeriesName();
		for (const file of library) {
			const used = file.usedBySeries || file.usedBySeasons.length > 0;
			if (used) {
				referenced += 1;
				continue;
			}
			const absolute = path.join(directory, file.name);
			let modifiedAt = 0;
			try {
				modifiedAt = (await fs.stat(absolute)).mtimeMs;
			} catch {
				// 扫描到一半被删掉：下次扫描就看不到了，这里忽略
				continue;
			}
			const stale = now - modifiedAt > PROTECT_MS;
			entries.push({
				seriesId,
				seriesTitle: displayTitle,
				name: file.name,
				size: file.size,
				modifiedAt: Math.round(modifiedAt),
				protected: !stale,
				absolute,
			});
			if (stale) {
				unusedBytes += file.size;
			}
		}
	}

	// 被合并的成员系列在首页看不到：把它们排到后面，主系列先出现，
	// 列表按系列分组时更贴近用户熟悉的顺序（成员的图仍可能被合并组引用，照常列出）
	const memberIds = new Set<string>();
	for (const series of all) {
		const [seriesId, mergedIds] = await Promise.all([series.id, series.mergedIds]);
		for (const id of mergedIds ?? []) {
			if (id !== seriesId) {
				memberIds.add(id);
			}
		}
	}
	const rankOf = (seriesId: string) => (memberIds.has(seriesId) ? 1 : 0);
	entries.sort((a, b) => {
		const rankA = rankOf(a.seriesId);
		const rankB = rankOf(b.seriesId);
		if (rankA !== rankB) {
			return rankA - rankB;
		}
		if (a.seriesId !== b.seriesId) {
			return a.seriesTitle.localeCompare(b.seriesTitle);
		}
		return a.name.localeCompare(b.name);
	});

	return {
		scannedAt: now,
		total,
		referenced,
		unusedBytes,
		items: entries.map(({ absolute: _absolute, ...item }) => item),
	};
}

/**
 * 启动一次清理。
 *
 * 立即返回任务快照（`state: running`），真正的删除在后台逐项进行，进度靠
 * `GET` 轮询同一个任务。**入参只接受扫描结果里的条目**（`seriesId` + `.img/<文件名>`），
 * 服务端逐项复核后才删：
 *
 * - 系列还在、文件还在、仍然没被引用、且不是十分钟内新建的；
 * - 任何一项不满足就跳过，原因写进 `failed`，不阻断其它项。
 */
export function startPrune(items: Array<{ seriesId: string; name: string }>): ImagePruneJob {
	dropExpiredJobs();
	const job: JobStore = {
		id: randomUUID(),
		state: 'running',
		total: items.length,
		done: 0,
		deleted: [],
		failed: [],
		startedAt: Date.now(),
		finishedAt: null,
	};
	jobs.set(job.id, job);
	void runPrune(job, items).catch((error: unknown) => {
		job.state = 'done';
		job.finishedAt = Date.now();
		job.failed.push({ seriesId: '', name: '', message: (error as Error).message });
	});
	return toJobView(job);
}

async function runPrune(job: JobStore, items: Array<{ seriesId: string; name: string }>) {
	const perSeries = new Map<string, Array<{ seriesId: string; name: string }>>();
	for (const item of items) {
		const list = perSeries.get(item.seriesId) ?? [];
		list.push(item);
		perSeries.set(item.seriesId, list);
	}

	const now = Date.now();
	for (const [seriesId, list] of perSeries) {
		let series: Series;
		try {
			series = await Series.getSeriesById(seriesId);
		} catch {
			for (const item of list) {
				job.failed.push({ seriesId, name: item.name, message: '系列已不存在' });
				job.done += 1;
			}
			continue;
		}
		// 重新取一次引用关系：扫描之后可能刚好被绑定
		const library = await series.getImageLibrary();
		const byName = new Map(library.map((file) => [file.name, file]));
		const directory = series.getDirectory();
		// `.img` 是链接时列出来的可能是别的目录的文件：这个系列一项都不删
		const imageDirectoryIsReal = await hasRealImageDirectory(directory);
		for (const item of list) {
			job.done += 1;
			const file = byName.get(item.name);
			if (!file) {
				job.failed.push({ seriesId, name: item.name, message: '文件已不存在' });
				continue;
			}
			if (file.usedBySeries || file.usedBySeasons.length > 0) {
				job.failed.push({ seriesId, name: item.name, message: '已被图集引用，保留' });
				continue;
			}
			if (!imageDirectoryIsReal) {
				job.failed.push({ seriesId, name: item.name, message: '图片目录不是真实目录（可能是链接），已跳过' });
				continue;
			}
			if (!isImageReference(item.name)) {
				job.failed.push({ seriesId, name: item.name, message: '文件名不合法' });
				continue;
			}
			const absolute = path.resolve(path.join(directory, item.name));
			// 双保险：拼出来的路径必须真的落在本系列的 `.img` 下
			if (!absolute.startsWith(path.join(path.resolve(directory), IMAGE_DIR_NAME) + path.sep)) {
				job.failed.push({ seriesId, name: item.name, message: '路径越界' });
				continue;
			}
			try {
				const stats = await fs.stat(absolute);
				if (now - stats.mtimeMs <= PROTECT_MS) {
					job.failed.push({ seriesId, name: item.name, message: '刚创建的文件，暂不清理' });
					continue;
				}
				await fs.unlink(absolute);
				job.deleted.push({ seriesId, name: item.name });
			} catch (error) {
				job.failed.push({ seriesId, name: item.name, message: (error as Error).message });
			}
		}
	}

	job.state = 'done';
	job.finishedAt = Date.now();
}

/** 任务快照；找不到（过期或被重启清掉）时返回 null */
export function findPruneJob(id: string): ImagePruneJob | null {
	dropExpiredJobs();
	const job = jobs.get(id);
	return job ? toJobView(job) : null;
}

function toJobView(job: JobStore): ImagePruneJob {
	return {
		id: job.id,
		state: job.state,
		total: job.total,
		done: job.done,
		deleted: [...job.deleted],
		failed: [...job.failed],
	};
}
