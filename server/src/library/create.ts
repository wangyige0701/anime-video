/**
 * 新建系列 / 新建季的编排。
 *
 * 创建这件事的核心是**先建目录、再让扫描把它们变成实体**：系列与季都来自目录扫描，
 * 直接手搓 `Series` / `Season` 实例会绕开库文件、id 派生与合并关系规范化。
 * 因此这里只做「目录 → 扫描 → 写资料」三步，任何一步失败都按「先季后系列、只删空目录」回滚。
 *
 * 目录名永远只是一个**名字**：真正的路径由 `resolveCreateTarget()` 用「已授权的父目录 + 规范化名」
 * 拼出来，调用方给不出绝对路径，也就没有路径穿越的入口。
 */
import { isUndefined } from '@wang-yige/utils';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Status } from '~shared/http-status';
import { IMAGE_DIR_NAME } from '~shared/library-dirs';
import { ApiError } from '~server/src/error';
import { Common } from '~server/data/common';
import { LibraryRoot } from '~server/data/library';
import { isImageReference, Series } from '~server/data/series';
import { Season } from '~server/data/season';
import { assertUserWritablePath, ensureImageDir, resolveCreateTarget } from './paths';
import { assertDiskSpace } from '~server/src/utils/disk';
import { getSubject } from '~server/src/integrations/bangumi/client';
import { downloadSubjectImages, type BangumiImageSize } from '~server/src/integrations/bangumi/images';
import { buildSeasonSlotRows, parseDate, stripSummary } from '~server/src/integrations/bangumi/sync';
import type { SeasonProfilePatch } from '~server/data/season';

/** 创建时能写的季资料字段：与 `PUT /season/:seasonId/profile` 同一套语义，只是可缺省 */
export interface SeasonCreateProfile {
	title?: string;
	description?: string;
	date?: { year: number; month: number } | null;
	types?: number[];
	status?: number;
}

/** 归属：缺省表示独立展示（新建系列的首季一定是独立的） */
export interface SeasonCreateEntry {
	asEntry: boolean;
	hostSeasonId?: string;
}

export interface SeasonCreateInput {
	directoryName: string;
	/** 绑定的条目；新建季允许为空（有些 OVA 在 Bangumi 没有条目） */
	subjectIds: number[];
	profile?: SeasonCreateProfile;
	entry?: SeasonCreateEntry;
	/** 顺序即季图集顺序；空数组表示不下载 */
	imageSizes?: BangumiImageSize[];
	/** 复用该系列 .img 里的已有图片（新建季时用）；顺序即追加顺序 */
	imageRefs?: string[];
}

export interface SeriesCreateInput {
	/** 允许根目录在 `getDirectories()` 里的下标 */
	rootIndex: number;
	directoryName: string;
	season: SeasonCreateInput;
	/** 系列主节点资料；缺省复制首季资料 */
	seriesProfile?: SeasonCreateProfile;
}

export interface CreateResult {
	series: Awaited<ReturnType<Series['getValue']>>;
	season: Awaited<ReturnType<Season['getValue']>>;
	warnings: string[];
}

/**
 * 前端新建抽屉的根目录选项。
 *
 * 只给下标与路径：抽屉提交的是 `rootIndex`，路径仅用于「最终创建在哪儿」的预览。
 * 路径本身就是系列 DTO 里已经暴露的信息，这里不额外泄露任何东西。
 */
export interface LibraryRootOption {
	index: number;
	path: string;
}

/** 把白名单转成带下标的选项；顺序必须与 `getDirectories()` 一致，`rootIndex` 才有意义 */
export function listLibraryRoots(directories: string[]): LibraryRootOption[] {
	return directories.map((directory, index) => ({ index, path: directory }));
}

/** 根目录下已有的一个系列，供「选择已有系列」下拉使用 */
export interface LibrarySeriesOption {
	id: string;
	/** 系列目录名：新建季时它就是父目录，也用来判重 */
	name: string;
	title: string;
	path: string;
	/** 已有季：新建季时用来判重，也是「并入现有季」的候选 */
	seasons: Array<{ id: string; name: string; title: string }>;
}

/**
 * 根目录下的目录现状（只读）。
 *
 * 新建抽屉在提交前要回答两个问题：这个系列目录名是不是已经有了？这个季目录名在目标系列里
 * 是不是已经有了？只看系列列表不够——根下可能放着还没被扫描成系列的普通目录（没有视频、
 * 或只有 `.img`），`createSeries()` 一样会 409。所以连目录名一起返回。
 *
 * **不强制重扫**：扫描是启动与 `updateSeries()` 的职责，这里只读缓存；
 * 结果稍旧最多是漏报一个新目录，提交时服务端仍会 409，错误文案会指向正确做法。
 */
export async function listLibraryEntries(rootIndex: number): Promise<{
	directories: string[];
	series: LibrarySeriesOption[];
}> {
	const roots = await Common.getDirectories();
	if (!Number.isInteger(rootIndex) || rootIndex < 0 || rootIndex >= roots.length) {
		throw new ApiError(Status.Failed, '根目录下标无效', '根目录下标无效');
	}
	const root = path.resolve(roots[rootIndex]!);
	const directories = await fs.readdir(root, { withFileTypes: true }).then(
		(entries) =>
			entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith('.')).map((entry) => entry.name),
		(error: unknown) => {
			// 盘符离线：建目录本来就做不了，如实说清楚，别让它伪装成「这里什么都没有」
			const message = `根目录不可读：${error instanceof Error ? error.message : String(error)}`;
			throw new ApiError(Status.Conflict, message, message);
		},
	);

	const collator = new Intl.Collator('zh-CN-u-co-pinyin', { usage: 'sort', sensitivity: 'base' });
	const series = (await Series.getAllSeries())
		.filter((item) => path.dirname(item.getDirectory()) === root)
		.sort((left, right) => collator.compare(left.getSeriesName(), right.getSeriesName()));
	const options = await Promise.all(
		series.map(async (item) => ({
			id: await item.id,
			name: item.getSeriesName(),
			title: await item.title,
			path: item.getDirectory(),
			seasons: await Promise.all(
				(await item.seasons).map(async (season) => ({
					id: await season.id,
					name: season.getSeasonName(),
					title: await season.title,
				})),
			),
		})),
	);
	return { directories, series: options };
}

/**
 * 「目录已存在」的 409 换成能指导下一步的说法。
 *
 * 原始文案只有「目录已存在」：用户不知道是要改名，还是本来想往这个系列里加一季。
 * 前端已经做了判重，这里兜住列表过期（刚在资源管理器里建了同名目录）的情况。
 */
function describeExistingTarget(error: unknown, label: string, hint: string) {
	if (error instanceof ApiError && error.code === Status.Conflict) {
		const message = `${label}已存在：${hint}`;
		return new ApiError(Status.Conflict, message, message);
	}
	return error;
}

/**
 * 解析允许根目录。
 *
 * 下标越界、根目录已从配置里移除、盘符离线都要在**建目录之前**拦下：
 * 后面每一步都假设这个根是活的。
 */
async function resolveRoot(rootIndex: number) {
	const roots = await Common.getDirectories();
	if (!Number.isInteger(rootIndex) || rootIndex < 0 || rootIndex >= roots.length) {
		throw new ApiError(Status.Failed, '根目录下标无效', '根目录下标无效');
	}
	const root = path.resolve(roots[rootIndex]!);
	// 已加载的直接返回；未加载的新根在这里现场建 v2 库文件。异常（旧格式、损坏、前缀冲突）
	// 统一转成 409：这不是「参数错了」，而是需要用户处理库状态。
	try {
		await LibraryRoot.load(root);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		throw new ApiError(Status.Conflict, message, message);
	}
	return root;
}

/** 从条目详情与用户填写推导季资料：用户填了就用用户的，没填才回落上游 */
/**
 * 组装季资料：用户给的字段优先，缺的从条目详情补。
 *
 * 不能因为「用户改了标题」就整体返回他的入参——那样简介与首播日期会一起丢掉，
 * 而确认页上它们明明还是从条目里读出来的。逐字段 `??` 合并才是「改哪个字段就只改哪个」。
 */
async function resolveProfile(profile: SeasonCreateProfile | undefined, subjectIds: number[]) {
	const subjectId = subjectIds[0];
	const detail = subjectId ? await getSubject(subjectId).catch(() => null) : null;
	if (!detail) {
		return profile;
	}
	return {
		title: profile?.title ?? (detail.name_cn || detail.name || ''),
		description: profile?.description ?? stripSummary(detail.summary),
		// `parseDate()` 返回 `[年, 月]`，`updateProfile()` 要 `{ year, month }`
		date: profile?.date ?? datePatchOf(detail.date),
		types: profile?.types,
		status: profile?.status,
	} satisfies SeasonCreateProfile;
}

/** `YYYY-MM-DD` → `{ year, month }`；解析不出来就不写（新建时不猜年份） */
function datePatchOf(value?: string) {
	const parsed = parseDate(value);
	return parsed ? { year: parsed[0], month: parsed[1] } : void 0;
}

/**
 * 把资料写进季。
 *
 * 空字段不写：新建时「没填」与「要清空」是同一件事（都是默认值），
 * 全部塞成 `''` 只会让季标题从目录名变成空串再回落一次，白写两遍。
 */
async function applyProfile(season: Season, profile: SeasonCreateProfile | undefined, subjectIds: number[]) {
	const patch: SeasonProfilePatch = {};
	if (profile?.title) {
		patch.title = profile.title;
	}
	if (!isUndefined(profile?.description)) {
		patch.description = profile.description;
	}
	if (!isUndefined(profile?.date)) {
		patch.date = profile.date;
	}
	if (profile?.types?.length) {
		patch.types = profile.types;
	}
	if (profile?.status) {
		patch.status = profile.status;
	}
	if (subjectIds.length) {
		patch.subjectIds = subjectIds;
	}
	if (Object.keys(patch).length) {
		await season.updateProfile(patch);
	}
}

/**
 * 校验复用的已有图片引用。
 *
 * 引用必须形如 `.img/x.jpg`（不是文件名，也不是绝对路径），且文件真实存在。
 * **整批 400，不静默丢项**：用户在图集里排好顺序，少一张却创建成功，比直接报错更难发现。
 * 校验在建目录之前调用，failure 不会留下半成品目录。
 */
async function resolveImageRefs(series: Series, refs: string[] | undefined) {
	const list = refs ?? [];
	if (!list.length) {
		return [];
	}
	const invalid = list.find((reference) => !isImageReference(reference));
	if (invalid) {
		throw new ApiError(Status.Failed, `图片引用无效：${invalid}`, `图片引用无效：${invalid}`);
	}
	const existing = new Set(await series.filterImageRefs(list));
	const missing = list.find((reference) => !existing.has(reference));
	if (missing) {
		throw new ApiError(Status.Failed, `图片不存在：${missing}`, `图片不存在：${missing}`);
	}
	return list;
}

/**
 * 下载封面并按请求顺序写入季图集，再把用户复用的已有图片追加在后面。
 *
 * 单张失败只记 warning：封面缺失不该让「目录已经建好、资料也写对了」的创建整体失败。
 * 图集写入用严格版 `updateImages()`，因此只提交真正下载成功的那些。
 *
 * 顺序约定：**下载的条目封面在前**（首图就是季封面），复用的已有图片追加在后。
 * 反过来会让「新建季但选了一张旧图」直接顶掉条目封面，用户多半没这个预期。
 */
async function applyImages(
	series: Series,
	season: Season,
	input: SeasonCreateInput,
	warnings: string[],
	reusedRefs: string[] = [],
) {
	const sizes = input.imageSizes ?? [];
	const subjectId = input.subjectIds[0];
	const download = sizes.length > 0 && !!subjectId;
	if (!download && !reusedRefs.length) {
		return;
	}

	const refs: string[] = [];
	if (download && subjectId) {
		try {
			const result = await downloadSubjectImages(series, [subjectId], sizes);
			for (const failure of result.failed) {
				warnings.push(`封面 ${failure.size} 未下载：${failure.message}`);
			}
			// 按尺寸取引用：文件名是内容哈希，不能再靠 `bgm-<条目>-<尺寸>` 前缀反查
			for (const size of sizes) {
				const matched = result.refs.find((item) => item.size === size)?.reference;
				if (matched && !refs.includes(matched)) {
					refs.push(matched);
				}
			}
		} catch (error) {
			// Bangumi 未配置、代理不可用都只影响封面：复用的已有图片仍然要写，
			// 更不能因为一张下载失败就把「目录已经建好、资料也写对了」的创建整体否掉
			warnings.push(`封面未下载：${error instanceof Error ? error.message : String(error)}`);
		}
	}

	for (const reference of reusedRefs) {
		if (!refs.includes(reference)) {
			refs.push(reference);
		}
	}
	if (refs.length) {
		await season.updateImages(refs);
	}
}

/**
 * 回滚：先季、后 `.img`、最后系列，全部 `rmdir`（只能删空目录）。
 *
 * 不用 `rm -rf`：万一用户在建目录与失败之间往里面放了文件，这里必须停下来而不是连文件一起删。
 * 删不掉的残留交给用户处理，日志里会留下路径。
 */
async function rollback(targets: { season?: string; series: string; img?: string }, log: (message: string) => void) {
	for (const target of [targets.season, targets.img, targets.series]) {
		if (!target) {
			continue;
		}
		await fs.rmdir(target).catch((error: NodeJS.ErrnoException) => {
			log(`回滚时未能删除 ${target}：${error.code ?? error.message}`);
		});
	}
}

/** 扫描后按「目录名 + 父目录」找实体：扫描是唯一可信来源，不要自己 new 实例 */
function findSeries(all: Series[], root: string, name: string) {
	return all.find((series) => series.getSeriesName() === name && path.dirname(series.getDirectory()) === root);
}

/**
 * 新建系列（连带首季）。
 *
 * 为什么必须同时建首季：季来自系列目录下的子目录扫描，直接放在系列根目录的视频不会被认成集。
 * 只建系列会得到一个「详情页空白、也绑不了资料」的空壳。
 */
/**
 * 新建季之后按 Bangumi 剧集补空集占位。
 *
 * 这是「新增季就先把已有剧集摆出来」的唯一入口：位置来自条目里真实的剧集，不按 `eps`
 * 估算。刚建出来的季目录一定是空的，所以不需要排除已覆盖的集号。
 *
 * **失败不阻断创建**：目录与资料已经写好了，拉不到剧集只是没有占位，
 * 用户之后可以在季标题行点「按 Bangumi 补齐集数」重试。
 */
async function applyBangumiSlots(season: Season, warnings: string[]) {
	const subjectIds = await season.subjectIds;
	if (!subjectIds.length) {
		return;
	}
	try {
		const rows = await buildSeasonSlotRows(subjectIds);
		const added = await season.syncSlots(rows, new Set());
		if (added.length) {
			await season.waitDataSave();
		}
	} catch (error) {
		warnings.push(
			`未能按 Bangumi 剧集生成空集占位：${error instanceof Error ? error.message : String(error)}（之后可在季标题行点「按 Bangumi 补齐集数」重试）`,
		);
	}
}

export async function createSeries(input: SeriesCreateInput, log: (message: string) => void): Promise<CreateResult> {
	const warnings: string[] = [];
	const root = await resolveRoot(input.rootIndex);
	await assertDiskSpace(root);

	// `resolveCreateTarget()` 负责名称策略、父目录授权、逃逸检查、`.data` 保护、已存在检查（含悬空链接）。
	// 之后一律用**它返回的路径**取目录名：归一化会改掉首尾空白与全角字符，拿原始输入比对会找不到实体
	let seriesTarget: string;
	try {
		seriesTarget = await resolveCreateTarget(root, input.directoryName);
	} catch (error) {
		throw describeExistingTarget(
			error,
			'系列目录',
			'要往这个系列里加一季，请在「系列目录名」里直接选择它；否则换一个目录名',
		);
	}
	const seriesName = path.basename(seriesTarget);
	const created: { season?: string; series: string; img?: string } = { series: seriesTarget };
	try {
		let seasonTarget: string;
		try {
			seasonTarget = await resolveCreateTarget(seriesTarget, input.season.directoryName);
		} catch (error) {
			throw describeExistingTarget(error, '季目录', '该系列下已有同名目录，换一个季目录名');
		}
		created.season = seasonTarget;
		const imgTarget = path.join(seriesTarget, IMAGE_DIR_NAME);
		assertUserWritablePath(imgTarget);
		await ensureImageDir(seriesTarget);

		// 扫描是唯一把目录变成实体的路径；`true` 表示强制重扫（新目录不在缓存里）
		const series = findSeries(await Series.getAllSeries(true), root, seriesName);
		if (!series) {
			throw new ApiError(Status.InternalServerError, '新建目录后未能扫描到系列', '新建目录后未能扫描到系列');
		}
		const seasonName = path.basename(seasonTarget);
		const season = (await Season.getAllSeasons(series)).find((item) => item.getSeasonName() === seasonName);
		if (!season) {
			throw new ApiError(Status.InternalServerError, '新建目录后未能扫描到季', '新建目录后未能扫描到季');
		}

		await applyProfile(
			season,
			await resolveProfile(input.season.profile, input.season.subjectIds),
			input.season.subjectIds,
		);
		const entry = input.season.entry ?? { asEntry: true, hostSeasonId: '' };
		await season.updateEntry(entry.asEntry, entry.hostSeasonId ?? '');
		await applyImages(series, season, input.season, warnings);

		// 抽屉里填的「系列资料」：**标题写系列自身**（与季标题互相独立，作者会把它当作品名），
		// 简介 / 日期 / 类型 / 状态写首季，再由主季投影给系列。
		//
		// 标题不取 Bangumi 条目标题：那是季的名字（「XX 第二季」），系列名只认用户填的值；
		// 没填就保持目录名，之后同步会在「标题等于目录名」时补上（见 `bangumi/sync.ts`）。
		if (input.seriesProfile) {
			const profile = await resolveProfile(input.seriesProfile, input.season.subjectIds);
			if (input.seriesProfile.title) {
				await series.updateTitle(input.seriesProfile.title);
			}
			await applyProfile(season, { ...profile, title: void 0 }, input.season.subjectIds);
		}
		await series.setMainSeason(await season.id);
		await series.waitDataSave();
		await applyBangumiSlots(season, warnings);

		return { series: await series.getValue(), season: await season.getValue(), warnings };
	} catch (error) {
		await rollback(created, log);
		// 目录删了但缓存里还留着实体：下一次扫描会自然丢，但当前请求不该再返回它
		await Series.updateSeries().catch(() => {});
		throw error;
	}
}

/** 新建季：目录固定在所属系列下，其余与新建系列的首季一致 */
export async function createSeason(
	seriesId: string,
	input: SeasonCreateInput,
	log: (message: string) => void,
): Promise<CreateResult> {
	const warnings: string[] = [];
	const series = await Series.getSeriesById(seriesId);
	await assertDiskSpace(series.getDirectory());
	// 复用图片先校验再建目录：引用不合法时不该留下一个空季目录
	const reusedRefs = await resolveImageRefs(series, input.imageRefs);

	const seriesTarget = series.getDirectory();
	const created: { season?: string; series: string } = { series: '' };
	try {
		let seasonTarget: string;
		try {
			seasonTarget = await resolveCreateTarget(seriesTarget, input.directoryName);
		} catch (error) {
			throw describeExistingTarget(error, '季目录', '这个系列下已有同名目录，换一个季目录名');
		}
		created.season = seasonTarget;

		await Series.updateSeries(seriesId);
		const seasonName = path.basename(seasonTarget);
		const owner = await Series.getSeriesById(seriesId);
		// updateSeries 已重扫本系列的季并等待集扫描完成，直接读同一轮结果；
		// 再调用 `Season.getAllSeasons()` 会重建所有季的集关系并重复扫描。
		const target = (await owner.seasons).find((item) => item.getSeasonName() === seasonName);
		if (!target) {
			throw new ApiError(Status.InternalServerError, '新建目录后未能扫描到季', '新建目录后未能扫描到季');
		}

		await applyProfile(target, await resolveProfile(input.profile, input.subjectIds), input.subjectIds);
		// 没有绑定条目时不存在「独立展示」这回事：默认并入（不独立）而不是留一个空壳卡片
		const entry = input.entry ?? { asEntry: input.subjectIds.length > 0, hostSeasonId: '' };
		await target.updateEntry(entry.asEntry, entry.hostSeasonId ?? '');
		await applyImages(owner, target, input, warnings, reusedRefs);
		// 与同步流程同一规则：系列还没有主季时，第一个绑上条目的季自动成为主季。
		// 系列资料是主季的投影，没有这条就会「新建季成功了但详情页没变化」。
		if (input.subjectIds.length && !(await owner.mainSeasonId)) {
			await owner.setMainSeason(await target.id);
		}
		await target.waitDataSave();
		await applyBangumiSlots(target, warnings);

		return { season: await target.getValue(), series: await series.getValue(), warnings };
	} catch (error) {
		// 只回滚这一季的目录：系列目录本身是既有的，`rmdir` 会删掉一个空的既有目录
		await rollback({ season: created.season, series: '' }, log);
		await Series.updateSeries(seriesId).catch(() => {});
		throw error;
	}
}
