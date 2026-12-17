import fs from 'node:fs/promises';
import path from 'node:path';
import { Status } from '~shared/http-status';
import type { Episode as IEpisode } from '~types/videos';
import { Episode } from '~server/data/episode';
import { Season } from '~server/data/season';
import { Series } from '~server/data/series';
import { ApiError } from '~server/src/error';
import { appendIdMap } from '~server/src/library/id-map';
import { assertUserWritablePath, assertWritableDirectory, ensureTrashDir } from '~server/src/library/paths';
import { exists, validateVideoPart, type FinalizeVideoResult, type ReplacedVideoInfo } from './complete';
import { CONTAINER_HINT, detectVideoContainer, type VideoContainer } from './container';
import { dropUploadSession, type UploadSession } from './session';

/**
 * 换源：用新文件替换某一集，并把旧 id 上的绑定迁到新 id。
 *
 * 为什么不像「新增一集」那样只靠扫描：`episode.id = md5(库前缀 + 系列/季/文件名)`，
 * 片源换了文件名就变了，id 必然跟着变。扫描只会「删旧行、插新行」，播放进度、上次观看、
 * 收藏全挂在旧 id 上，等于集体失联。因此这里显式做三件事：
 *
 * 1. 新文件落位（名字归一化 + 季内重名加后缀，绝不覆盖别的集，也绝不覆盖旧文件）；
 * 2. 旧文件移入库根 `.trash/episodes/`（不删除，删是用户的决定）；
 * 3. 向 `.data/idmap.json` 追加 old→new，并把结果随响应带回，前端立即重映射。
 *
 * 旧行的 `title` / `sort` / `kind` 原样搬到新行：用户改过的标题与特别篇标记不该因为换源丢失。
 *
 * 失败语义与新增一致：**改名之前**任何一步失败，磁盘上只有 `.part`，库与已有集不受影响。
 * 改名之后才动旧文件与库，因此不会出现「旧文件没了、新文件也没落位」的中间态。
 */
export async function replaceVideoSource(
	session: UploadSession,
	log: (message: string) => void,
): Promise<FinalizeVideoResult> {
	const oldEpisodeId = session.replaceEpisodeId;
	if (!oldEpisodeId || !session.seasonId) {
		throw new ApiError(Status.Failed, '换源会话缺少目标集', '换源会话缺少目标集');
	}
	const container = await validateVideoPart(session);
	const result = await replaceEpisodeWithFile(
		{
			seriesId: session.seriesId,
			seasonId: session.seasonId,
			episodeId: oldEpisodeId,
			targetDir: session.targetDir,
			sourcePath: session.partPath,
			fileName: session.fileName,
			sourceId: session.sourceId?.trim() || 'upload',
			container,
		},
		log,
	);
	dropUploadSession(session.uploadId);
	return result;
}

/**
 * 换源的文件来源。
 *
 * 上传与「下载完成后替换」共用这一段：两者的新文件都在一个待落位的位置
 * （上传是 `.part`，下载是下载器目录里的文件），校验与 id 迁移完全一样。
 * 调用方负责校验容器——上传要额外比对声明体积，下载没有声明值。
 */
export interface ReplaceWithFileInput {
	seriesId: string;
	seasonId: string;
	/** 要替换的集 */
	episodeId: string;
	/** 落位目标目录（季目录） */
	targetDir: string;
	/** 新片源文件的绝对路径 */
	sourcePath: string;
	/** 落位后的文件名（已归一化） */
	fileName: string;
	sourceId: string;
	container: VideoContainer;
}

/**
 * 用任意已校验的文件替换某一集。
 *
 * 见本文件顶部的取舍：改名之前任何一步失败，磁盘与库都不受影响；改名之后才动旧文件与库。
 */
export async function replaceEpisodeWithFile(
	input: ReplaceWithFileInput,
	log: (message: string) => void,
): Promise<FinalizeVideoResult> {
	const { seriesId, seasonId, episodeId: oldEpisodeId } = input;
	const season = await Series.getSeasonById(seasonId);
	const oldEpisode = await Series.getEpisodeById(oldEpisodeId);
	// 集 id 与季 id 必须相互印证：伪造请求不能拿别的季的集 id 来换源
	if ((await oldEpisode.getSeason().id) !== (await season.id)) {
		throw new ApiError(
			Status.Failed,
			'这一集不属于目标季，请刷新页面后重试',
			'这一集不属于目标季，请刷新页面后重试',
		);
	}

	const oldPath = oldEpisode.getDirectory();
	const snapshot = {
		title: await oldEpisode.title,
		sort: await oldEpisode.sort,
		episodeNumber: await oldEpisode.episodeNumber,
		// 合并集的区间也要跟着搬：只搬起始集号会让「1-3」在换源后变成「1」
		episodeNumberEnd: await oldEpisode.episodeNumberEnd,
		kind: await oldEpisode.kind,
		sourceId: await oldEpisode.sourceId,
	};

	const nextSourceId = input.sourceId.trim() || 'upload';
	// 本地文件永远可以再换一次（源标识都是 `upload`），只有网络片源才谈得上「已经是该源」
	if (nextSourceId !== 'upload' && snapshot.sourceId && nextSourceId === snapshot.sourceId) {
		throw new ApiError(Status.Conflict, '这一集已经是该片源，不需要重复更换', '这一集已经是该片源，不需要重复更换');
	}

	// 目标名：先看季里已有什么（含旧文件），重名时加 -2/-3，绝不覆盖
	const targetName = await resolveTargetName(input.targetDir, input.fileName, input.sourcePath);
	const target = path.join(input.targetDir, targetName);
	assertUserWritablePath(target);
	if (path.dirname(path.resolve(target)) !== path.resolve(input.targetDir)) {
		throw new ApiError(Status.Failed, '文件路径超出目标目录', '文件路径超出目标目录');
	}
	// 落位前复核目标目录：会话可能存活 30 分钟，期间目录被换成指向根外的链接只能在这里拦住
	await assertWritableDirectory(input.targetDir);
	// 下载器常把文件直接下在季目录里：此时「源」就是「目标」，既不用搬也不该判冲突
	const inPlace = path.resolve(input.sourcePath) === path.resolve(target);
	if (!inPlace && (await exists(target))) {
		// readdir 之后才出现的同名文件（外部拷贝）：宁可报冲突，也不动别人的文件
		throw new ApiError(Status.Conflict, `「${targetName}」已存在，无法落位`, `「${targetName}」已存在，无法落位`);
	}

	if (!inPlace) {
		await moveIntoPlace(input.sourcePath, target);
	}

	// 旧文件只在「已确认是季目录里的普通文件」时才移动；符号链接与外部路径按原样留着
	const trashed = await moveToTrash(oldEpisode, log);

	// 扫描登记新集：旧行因为文件消失被摘掉，新行按默认值插入
	await Series.updateSeries(seriesId);

	const refreshed = await Series.getSeasonById(seasonId);
	const newEpisode = await findEpisodeByPath(refreshed, target);
	if (!newEpisode) {
		const message = '片源已落位，但扫描没有登记成集：请在详情页刷新查看';
		throw new ApiError(Status.InternalServerError, message, message);
	}

	await restoreEpisodeProfile(newEpisode, snapshot, nextSourceId);

	const newEpisodeId = await newEpisode.id;
	const patch = { [oldEpisodeId]: newEpisodeId };
	const merged = await appendIdMap((await Series.getSeriesById(seriesId)).getLibrary().root, {
		episodes: patch,
	}).catch((error: unknown) => {
		const message = `片源已更换，但 id 映射写入失败：${error instanceof Error ? error.message : String(error)}`;
		throw new ApiError(Status.InternalServerError, message, message);
	});

	await newEpisode.waitDataSave();
	await dropHlsInstances([oldPath, target], log);

	const episode = await newEpisode.getValue();
	return {
		episodeId: newEpisodeId,
		path: newEpisode.getDirectory(),
		fileName: targetName,
		container: input.container,
		replace: {
			oldEpisodeId,
			episode,
			idMapPatch: { generatedAt: merged.generatedAt, series: {}, seasons: {}, episodes: patch },
			trashed,
		} satisfies ReplacedVideoInfo,
	};
}

/**
 * 用季目录里**已有的文件**替换某一集。
 *
 * 外部客户端（迅雷这类不走本服务任务的下载器）下完之后，用户把文件放进季目录，
 * 扫描只会让这一季「多出一集」——没有任何手段把它和目标集关联起来，详情页还会同时
 * 看到新旧两份文件。这条路径把「已经在季目录里的文件」当成新片源，复用
 * `replaceEpisodeWithFile()`：校验容器 → 旧文件进回收站 → id 迁移 → 资料跟着搬。
 *
 * 文件名**保持原样**，不套 `normalizeEntryName()`：真实下载名常带全角斜杠这类字符，
 * NFKC 之后会被判非法，而这些文件已经在磁盘上、本来就是合法的；改名只会让用户
 * 在自己的目录里找不到文件。这里只校验「是季目录第一层的普通文件、扩展名与容器可信」。
 *
 * @param fileName 季目录里的文件名（不含路径）；必须与目标集不是同一个文件
 */
export async function replaceEpisodeFromSeasonFile(
	input: { seasonId: string; episodeId: string; fileName: string },
	log: (message: string) => void,
): Promise<FinalizeVideoResult> {
	const season = await Series.getSeasonById(input.seasonId);
	const directory = season.getDirectory();
	const name = input.fileName.trim();
	if (!name || name !== path.basename(name) || name.startsWith('.')) {
		const message = '文件名不合法：只能选这一季目录里已有的文件';
		throw new ApiError(Status.Failed, message, message);
	}
	const sourcePath = path.join(directory, name);
	if (path.dirname(path.resolve(sourcePath)) !== path.resolve(directory)) {
		const message = '文件名不合法：只能选这一季目录里已有的文件';
		throw new ApiError(Status.Failed, message, message);
	}

	// 普通文件才算：符号链接、目录、刚被删掉的文件都不能当片源
	const stats = await fs.lstat(sourcePath).catch(() => null);
	if (!stats?.isFile()) {
		const message = '这一季目录里找不到该文件，可能已被移动或删除';
		throw new ApiError(Status.Failed, message, message);
	}
	const extension = path.extname(name).toLowerCase();
	const allowed = __APP_CONFIG__.server.allowedVideoExtensions;
	if (!allowed.includes(extension)) {
		const message = `不支持的扩展名 ${extension || '(无)'}：只接受 ${allowed.join(' / ')}`;
		throw new ApiError(Status.Failed, message, message);
	}

	const oldEpisode = await Series.getEpisodeById(input.episodeId);
	// 选自己换自己：把旧文件移进回收站、id 再映射一遍，等于把这一集的片源弄没
	if (path.resolve(oldEpisode.getDirectory()) === path.resolve(sourcePath)) {
		const message = '这就是这一集自己的文件，不需要换源';
		throw new ApiError(Status.Failed, message, message);
	}
	const container = await detectVideoContainer(sourcePath);
	if (!container) {
		const message = `文件内容不是可识别的视频容器（${CONTAINER_HINT}）`;
		throw new ApiError(Status.Failed, message, message);
	}

	return await replaceEpisodeWithFile(
		{
			seriesId: season.getSeries().getSeriesId(),
			seasonId: input.seasonId,
			episodeId: input.episodeId,
			targetDir: directory,
			sourcePath,
			fileName: name,
			// 本机文件与上传同一档：两者都可以再换一次，只有网络片源按 infohash 去重
			sourceId: 'upload',
			container,
		},
		log,
	);
}

/**
 * 把新文件搬到目标位置。
 *
 * 同卷直接 `rename`；跨卷（下载器目录在另一个盘）先 `copy` 再删源——`rename` 跨设备会
 * 直接抛 `EXDEV`，没有回退就等于「跨盘下载永远落不了位」。
 *
 * 先 copy 后删源，且 copy 失败时源文件仍在：宁可多一份垃圾，也不要有半截目标文件。
 */
export async function moveIntoPlace(source: string, target: string) {
	try {
		await fs.rename(source, target);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== 'EXDEV') {
			throw error;
		}
		await fs.copyFile(source, target);
		const [sourceStats, targetStats] = await Promise.all([fs.stat(source), fs.stat(target)]);
		if (sourceStats.size !== targetStats.size) {
			// 大小不符说明拷贝被截断：删掉残片，源文件保留，用户还能重试
			await fs.rm(target, { force: true }).catch(() => void 0);
			throw new ApiError(
				Status.InternalServerError,
				'跨盘拷贝后大小不符，已保留源文件',
				'跨盘拷贝后大小不符，已保留源文件',
			);
		}
		await fs.rm(source, { force: true }).catch(() => void 0);
	}
}

/**
 * 季内不重名的目标文件名。
 *
 * 只看文件、不看目录：季目录里的子目录不是集，但同名也会让 `fs.rename` 覆盖失败，
 * 所以一并算进占用集合。比较用小写——Windows 上 `A.mp4` 与 `a.mp4` 是同一个文件。
 *
 * `sourcePath` 是「即将落位的那个文件」：下载器把文件下在季目录里时，它自己就占着一个名字，
 * 不排除掉会让每一次落位都无端多出 `-2` 后缀。
 */
export async function resolveTargetName(directory: string, fileName: string, sourcePath?: string): Promise<string> {
	const occupied = new Set((await fs.readdir(directory)).map((name) => name.toLowerCase()));
	if (sourcePath && path.resolve(path.dirname(sourcePath)) === path.resolve(directory)) {
		occupied.delete(path.basename(sourcePath).toLowerCase());
	}
	if (!occupied.has(fileName.toLowerCase())) {
		return fileName;
	}
	const extension = path.extname(fileName);
	const base = fileName.slice(0, fileName.length - extension.length);
	for (let index = 2; index <= 999; index++) {
		const candidate = `${base}-${index}${extension}`;
		if (!occupied.has(candidate.toLowerCase())) {
			return candidate;
		}
	}
	throw new ApiError(Status.Conflict, '同一季里同名文件过多，请改一个文件名', '同一季里同名文件过多，请改一个文件名');
}

/**
 * 把旧文件移入回收目录。
 *
 * 失败不阻断换源：旧文件留在原位，扫描会把它当成另一集，用户仍能在详情页看到它。
 * 这比「为了移走旧文件而让整次换源失败」合理——新文件已经落位、id 迁移也必须发生。
 */
async function moveToTrash(oldEpisode: Episode, log: (message: string) => void) {
	const source = oldEpisode.getDirectory();
	try {
		const stats = await fs.lstat(source);
		// 符号链接一律不动：移走链接不会带走目标文件，反而让「旧片源」指向神秘消失
		if (!stats.isFile()) {
			log(`旧片源不是普通文件，保持原位：${source}`);
			return false;
		}
		// 建目录时顺手补隐藏属性：`.trash` 与 `.data` / `.img` 同属内部目录
		const directory = await ensureTrashDir(oldEpisode.getSeason().getSeries().getLibrary().root);
		const target = await unusedTrashPath(directory, path.basename(source));
		await fs.rename(source, target);
		return true;
	} catch (error) {
		log(
			`旧片源移动到回收目录失败，保持原位：${source}（${error instanceof Error ? error.message : String(error)}）`,
		);
		return false;
	}
}

/** 回收目录里的目标路径：`<yyyyMMddHHmmss>-<原文件名>`，同一秒内多次换源加序号 */
async function unusedTrashPath(directory: string, fileName: string) {
	const stamp = formatStamp(new Date());
	let candidate = path.join(directory, `${stamp}-${fileName}`);
	for (let index = 2; await exists(candidate); index++) {
		candidate = path.join(directory, `${stamp}-${index}-${fileName}`);
	}
	return candidate;
}

function formatStamp(date: Date) {
	const pad = (value: number) => String(value).padStart(2, '0');
	return (
		`${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
		`${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
	);
}

/**
 * 在季里按绝对路径找集。
 *
 * 调用方刚执行过 `Series.updateSeries()`：季重扫已重建 `episodePromise` 并扫描完本季，
 * 直接读当前季的 `episodes` 即可，不再触发一次 `Episode.getAllEpisodes()` 重复枚举。
 */
export async function findEpisodeByPath(season: Season, target: string) {
	for (const episode of await season.episodes) {
		if (path.resolve(episode.getDirectory()) === path.resolve(target)) {
			return episode;
		}
	}
	return null;
}

/**
 * 旧行的资料搬到新行。
 *
 * 顺序固定：先写标题/类型/片源，最后重排——`updateEpisodeSort()` 会统一重编号 1..N，
 * 先排后写也能得到同样结果，但中间态里集数是 N+1（新集排在末尾），排完再看更直观。
 */
async function restoreEpisodeProfile(
	episode: Episode,
	snapshot: {
		title: string;
		sort: number;
		episodeNumber?: number;
		episodeNumberEnd?: number;
		kind: IEpisode['kind'];
		sourceId: string;
	},
	sourceId: string,
) {
	await episode.updateTitle(snapshot.title);
	await episode.updateKind(snapshot.kind);
	await episode.rewriteEpisodeNumber(snapshot.episodeNumber, snapshot.episodeNumberEnd);
	await episode.updateSourceId(sourceId);
	const season = episode.getSeason();
	// 扫描把新集排在末尾；搬到旧位置才是「同一集的片源变了」，而不是「多了一集」
	await season.updateEpisodeSort(() => episode, snapshot.sort);
}

/**
 * 清掉新旧路径的 HLS 实例。
 *
 * 旧路径的分片缓存全是旧内容；新路径若曾被同名文件占用过（不可能，重名会加后缀）
 * 也要一起清。原生模块缺失时只记日志——换源本身不依赖播放缓存。
 */
async function dropHlsInstances(paths: string[], log: (message: string) => void) {
	try {
		const { HlsManage } = await import('~server/src/hls');
		for (const target of paths) {
			HlsManage.drop(target);
		}
	} catch (error) {
		log(`清理 HLS 缓存失败：${error instanceof Error ? error.message : String(error)}`);
	}
}
