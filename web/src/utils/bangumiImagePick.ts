/**
 * 同步确认页的图片选择。
 *
 * 一个节点（系列主节点或某一季）的图片是**有序数组**，元素有两种来源：
 * - `remote`：Bangumi 条目的某一档封面，尚未下载；只有 `subjectId + size`，
 *   预览地址只用来渲染缩略图，下载发生在用户点「开始同步」之后；
 * - `local`：`.img/` 里已有的文件，直接持有引用名。
 *
 * 之所以把「未下载」也放进同一个序列，是因为用户排的是最终顺序：如果远程图先单独
 * 放一边、下载完再追加，顺序就不可控了。这里只做纯数据转换，下载与写入都在调用方。
 */
import { isUndefined } from '@wang-yige/utils';
import type {
	BangumiApplyInput,
	BangumiImageSize,
	BangumiPreviewResult,
	BangumiPreviewSubject,
} from '@/@types/bangumi-sync';
import type { BangumiCurrentSnapshot } from '@/utils/bangumiSync';
import { getImageUrl } from '~shared/server-route-config';
import { BANGUMI_IMAGE_SUBJECTS_MAX } from '~shared/bangumi-images';
import { IMAGE_REFERENCE_PREFIX } from '~shared/library-dirs';

/**
 * 节点键：系列主节点用 `series`（主系列）或 `series:<系列 id>`（成员系列），季节点用季 id。
 *
 * 合并组里有多个系列主节点：每个系列有自己的 `.img`、自己的主节点图集。只用一个
 * `series` 键会让成员系列的封面无处安放，也让「修改成员封面」变成「改主系列封面」。
 */
export const SERIES_IMAGE_NODE = 'series';
const MEMBER_SERIES_NODE_PREFIX = 'series:';

/** 某个系列主节点的键：主系列沿用固定值（兼容既有入参），成员带自己的 id */
export function seriesImageNode(seriesId: string, mainSeriesId: string) {
	return seriesId === mainSeriesId ? SERIES_IMAGE_NODE : `${MEMBER_SERIES_NODE_PREFIX}${seriesId}`;
}

/** 是否是系列主节点（主系列或成员系列），区别于季节点 */
export function isSeriesImageNode(nodeKey: string) {
	return nodeKey === SERIES_IMAGE_NODE || nodeKey.startsWith(MEMBER_SERIES_NODE_PREFIX);
}

/** 系列主节点的系列 id；主系列节点返回空串（它的 id 由调用方给） */
export function seriesIdOfImageNode(nodeKey: string) {
	if (!nodeKey.startsWith(MEMBER_SERIES_NODE_PREFIX)) {
		return '';
	}
	return nodeKey.slice(MEMBER_SERIES_NODE_PREFIX.length);
}

/** 系列封面只使用本系列所属季的条目；季封面只使用该季绑定的条目。 */
export function imageSubjectsForNode(preview: BangumiPreviewResult | null, nodeKey: string, mainSeriesId: string) {
	if (!preview) {
		return [];
	}
	const subjectIds = isSeriesImageNode(nodeKey)
		? preview.seasons
				.filter((season) => season.seriesId === (seriesIdOfImageNode(nodeKey) || mainSeriesId))
				.flatMap((season) => season.subjectIds)
		: (preview.seasons.find((season) => season.seasonId === nodeKey)?.subjectIds ?? []);
	const ids = new Set(subjectIds);
	return preview.subjects.filter((subject) => ids.has(subject.subjectId));
}

export interface ImagePick {
	/** 唯一键：远程项 `bgm:<subjectId>:<size>`，本地项 `local:<引用名>` */
	key: string;
	source: 'remote' | 'local';
	/** 远程项来源条目 */
	subjectId?: number;
	/** 远程项尺寸 */
	size?: BangumiImageSize;
	/** 缩略图地址（远程项为 Bangumi 地址，本地项为图片接口地址） */
	url: string;
	/** 本地项的引用名，形如 `.img/x.jpg` */
	ref?: string;
}

/** 远程项的唯一键：同一条目的同一档只有一张图 */
export function remotePickKey(subjectId: number, size: BangumiImageSize) {
	return `bgm:${subjectId}:${size}`;
}

export function localPickKey(reference: string) {
	return `local:${reference}`;
}

export function createRemotePick(subjectId: number, size: BangumiImageSize, url: string): ImagePick {
	return { key: remotePickKey(subjectId, size), source: 'remote', subjectId, size, url };
}

export function createLocalPick(reference: string, url: string): ImagePick {
	return { key: localPickKey(reference), source: 'local', ref: reference, url };
}

/**
 * 把一个节点的可选远程图摊平成列表。
 *
 * 只保留四种可下载尺寸：`grid` 是列表缩略图，下载下来放进季图集会是一张糊图。
 * 顺序固定为「条目顺序 × 尺寸档位（由大到小）」，让面板每次打开都是同一个布局。
 */
export function remotePicksOf(subjects: BangumiPreviewSubject[]): ImagePick[] {
	const sizes: BangumiImageSize[] = ['large', 'common', 'medium', 'small'];
	const picks: ImagePick[] = [];
	for (const subject of subjects) {
		for (const size of sizes) {
			const url = subject.images[size];
			if (url) {
				picks.push(createRemotePick(subject.subjectId, size, url));
			}
		}
	}
	return picks;
}

/** 规格切换后只保留该规格有图片的条目，空组不能占据图片池。 */
export function remoteGroupsForSize(subjects: BangumiPreviewSubject[], size: BangumiImageSize) {
	return subjects
		.map((subject) => ({ subject, picks: remotePicksOf([subject]).filter((pick) => pick.size === size) }))
		.filter((group) => group.picks.length > 0);
}

/**
 * 引用的文件名：`.img/a.jpg` 与 `E:\库\某动画\.img\a.jpg` 都是 `a.jpg`。
 *
 * 两侧的形态本来就不一样——提交用 `.img/` 引用（服务端要求），而详情 DTO 给的是
 * 绝对路径（`Season.readers.images` 按系列目录拼好）。按字符逐位比较永远不会相等，
 * 结果是「什么都没改也每次都覆盖一次图集」。同一节点的图都在同系列 `.img` 里，
 * 文件名足以判断是否同一张。
 */
export function imageRefName(reference: string) {
	const parts = reference.split(/[\\/]+/);
	return parts[parts.length - 1] ?? '';
}

/** 序列是否一致：同一组文件、同样顺序才算一致（比较文件名，见 `imageRefName`） */
export function sameRefs(a: string[], b: string[]) {
	if (a.length !== b.length) {
		return false;
	}
	return a.every((ref, index) => imageRefName(ref) === imageRefName(b[index]!));
}

/**
 * 把图集里的路径还原成可以提交的引用。
 *
 * 图集可能来自详情 DTO（绝对路径），也可能来自 `getSeriesImages()`（`.img/` 引用），
 * 两种都归一到 `.img/<文件名>`。名字取不到（空串）时返回 `null`，由调用方过滤。
 */
export function albumRefOf(pathName: string): string | null {
	const name = imageRefName(pathName);
	return name ? `${IMAGE_REFERENCE_PREFIX}${name}` : null;
}

/**
 * 用当前图集生成初始选择。
 *
 * 图片是「覆盖」语义：如果把已选区域留空，用户只想补一张封面时，提交会把原有图集
 * 整个替换掉。默认铺上现有图集，用户就是「在现有顺序上增删调整」。
 */
export function picksFromAlbum(album: string[]): ImagePick[] {
	const picks: ImagePick[] = [];
	for (const pathName of album) {
		const reference = albumRefOf(pathName);
		if (reference) {
			// `url` 是给 `<img>` 直接用的展示地址：DTO 给的是绝对路径，
			// 交给图片接口才拿得到内容（原样塞进 src 会变成 file:// 加载失败）
			picks.push(createLocalPick(reference, getImageUrl(pathName)));
		}
	}
	return picks;
}

/**
 * 补出还没初始化过的节点（已有选择的不动：那是用户改过的）。
 *
 * @param nodes 本次预览涉及的节点键（各系列主节点与各季 id）
 */
export function prefillImagePicks(
	nodes: string[],
	current: BangumiCurrentSnapshot,
	existing: Record<string, ImagePick[]>,
): Record<string, ImagePick[]> {
	const next = { ...existing };
	for (const node of nodes) {
		if (next[node]) {
			continue;
		}
		next[node] = picksFromAlbum(currentAlbumOf(node, current));
	}
	return next;
}

/** 某个节点的当前图集（快照里查）；系列主节点按各自的系列取，季节点按季取 */
function currentAlbumOf(nodeKey: string, current: BangumiCurrentSnapshot) {
	if (nodeKey === SERIES_IMAGE_NODE) {
		return current.series.images;
	}
	const seriesId = seriesIdOfImageNode(nodeKey);
	if (seriesId) {
		return current.members?.find((member) => member.seriesId === seriesId)?.images ?? [];
	}
	return current.seasons.find((season) => season.seasonId === nodeKey)?.images ?? [];
}

/**
 * 本次真正会因为图片而写入的节点数，用于页脚汇总。
 *
 * 只统计「与当前图集不同」的节点：预填之后每个节点都有选择，若把选择总数当写入数，
 * 页脚会显示「图片 20 张」而实际一张都没改。含远程项的节点一律算变化——
 * 远程图不在现有图集里，一定会被下载并写入。
 */
export function countChangedImagePicks(picks: Record<string, ImagePick[]>, current: BangumiCurrentSnapshot) {
	let total = 0;
	for (const [nodeKey, list] of Object.entries(picks)) {
		if (!list.length) {
			continue;
		}
		if (list.some((pick) => pick.source === 'remote')) {
			total += list.length;
			continue;
		}
		const refs = list.map((pick) => pick.ref).filter((ref): ref is string => Boolean(ref));
		if (!sameRefs(refs, currentAlbumOf(nodeKey, current))) {
			total += list.length;
		}
	}
	return total;
}

/** 一次下载请求：同一系列、同一尺寸的条目合在一起发 */
export interface DownloadGroup {
	/**
	 * 图片要落到的系列目录。
	 *
	 * 合并组里成员的季有自己的目录与 `.img`，季图集引用相对**自己**的系列；
	 * 全下到主系列会让成员季的引用在它自己的 `.img` 里找不到，`apply` 整次拒绝。
	 */
	seriesId: string;
	size: BangumiImageSize;
	subjectIds: number[];
}

/**
 * 汇总一次批量下载要请求的分组：**按「系列 + 尺寸」分组**，每组只带真正选了这一档的条目。
 *
 * 服务端按 `subjectIds × sizes` 展开下载，如果所有条目与所有尺寸混在一个请求里，
 * 「A 只要 large、B 只要 common」会下载成 4 张：多出来的两张既没人引用，
 * 也会一直躺在 `.img` 里。分组后请求数最多「系列数 × 4」，且只下载选中的组合。
 *
 * 跨节点同一「条目 + 尺寸」仍要合并（同一系列内），不同季共用一个封面时只下一次；
 * 不同系列则各下一次——文件名相同，落在各自 `.img`，互不影响。
 *
 * @param seriesIdOf 节点键 → 该节点所属系列；主节点是主系列，季节点是季自己的系列
 */
export function collectDownloadGroups(
	picksByNode: Record<string, ImagePick[]>,
	seriesIdOf: (nodeKey: string) => string,
): DownloadGroup[] {
	const groups = new Map<string, DownloadGroup>();
	for (const [nodeKey, picks] of Object.entries(picksByNode)) {
		const seriesId = seriesIdOf(nodeKey);
		for (const pick of picks) {
			if (pick.source !== 'remote' || isUndefined(pick.subjectId) || !pick.size) {
				continue;
			}
			const key = `${seriesId}|${pick.size}`;
			const group = groups.get(key) ?? { seriesId, size: pick.size, subjectIds: [] };
			if (!group.subjectIds.includes(pick.subjectId)) {
				group.subjectIds.push(pick.subjectId);
			}
			groups.set(key, group);
		}
	}
	return [...groups.values()];
}

/** 图片下载接口单次接受的上限在 `shared/bangumi-images.ts`；按组拆请求并保留原顺序。 */
export function splitDownloadGroups(groups: readonly DownloadGroup[]): DownloadGroup[] {
	const limit = BANGUMI_IMAGE_SUBJECTS_MAX;
	const batches: DownloadGroup[] = [];
	for (const group of groups) {
		for (let index = 0; index < group.subjectIds.length; index += limit) {
			batches.push({ ...group, subjectIds: group.subjectIds.slice(index, index + limit) });
		}
	}
	return batches;
}

/** 当前规格全选时只追加尚未选中的项，维持原有封面顺序。 */
export function appendUniqueImagePicks(current: readonly ImagePick[], candidates: readonly ImagePick[]): ImagePick[] {
	const keys = new Set(current.map((pick) => pick.key));
	const added: ImagePick[] = [];
	for (const pick of candidates) {
		if (!keys.has(pick.key)) {
			keys.add(pick.key);
			added.push(pick);
		}
	}
	return [...current, ...added];
}

/**
 * 把下载结果还原成 `远程项键 → 引用`。
 *
 * 优先用服务端返回的 `refs`（条目 + 尺寸 → 引用）：文件名已改成内容哈希，
 * 不能再从 `.img/bgm-<条目>-<尺寸>.jpg` 这种旧命名里反推。
 * 旧的 `created` / `skipped` 只是文件清单，保留正则回落以兼容不返回 `refs` 的响应。
 */
export function mapDownloadResults(result: {
	created: string[];
	skipped: string[];
	refs?: Array<{ subjectId: number; size: BangumiImageSize; reference: string }>;
}) {
	const mapping = new Map<string, string>();
	for (const item of result.refs ?? []) {
		mapping.set(remotePickKey(item.subjectId, item.size), item.reference);
	}
	if (mapping.size) {
		return mapping;
	}
	for (const reference of [...result.created, ...result.skipped]) {
		const matched = /(?:^|\/)bgm-(\d+)-(large|common|medium|small)\.[a-z]+$/.exec(reference);
		if (!matched) {
			continue;
		}
		mapping.set(remotePickKey(Number(matched[1]), matched[2] as BangumiImageSize), reference);
	}
	return mapping;
}

export interface ResolvedPicks {
	/** 可以提交的引用序列（已按用户排序） */
	refs: string[];
	/** 没能解析出引用的项（下载失败），由界面标红并允许重试 */
	unresolved: ImagePick[];
}

/**
 * 把选择序列还原成引用序列。
 *
 * 解析失败项被**跳过**而不是占位：提交一个不存在的引用会让服务端整次拒绝，
 * 于是「一张图下载失败」会连锁成「整次同步失败」，与设计里「不阻断其它字段」相反。
 * 跳过的项由调用方提示，用户重试后顺序会重新计算。
 */
export function resolvePicks(picks: ImagePick[], downloaded: Map<string, string>): ResolvedPicks {
	const refs: string[] = [];
	const unresolved: ImagePick[] = [];
	for (const pick of picks) {
		if (pick.source === 'local') {
			if (pick.ref) {
				refs.push(pick.ref);
			}
			continue;
		}
		const reference = downloaded.get(pick.key);
		if (reference) {
			refs.push(reference);
		} else {
			unresolved.push(pick);
		}
	}
	return { refs: [...new Set(refs)], unresolved };
}

/**
 * 把图片选择合并进 `apply` 入参。
 *
 * 四个细节不能省：
 * 1. **不修改传进来的 `input`**：它直接来自 `computed`（`buildApplyInput()` 的结果），
 *    原地 `push` / 改字段会把缓存里的对象一并改掉，页脚的汇总再读它就会把图片算两遍。
 * 2. **只有顺序真的变了才提交**：图片是「覆盖」语义，把没改动的节点也带上，
 *    会让服务端多做一次无意义的图集写入，也让返回的「写入项」虚高。
 * 3. **只有图片变化时也要补出该项**：`buildApplyInput()` 会跳过「除 seasonId 外没内容」
 *    的季，而「只换了一张封面」正是这种情况。
 * 4. **空选择不代表清空**：节点没有选择时直接跳过。界面上「一张都不留」与
 *    「还没打开过面板」无法区分，而清空图集是破坏性操作，不该由沉默的默认值触发。
 * 5. **下载结果按系列查**：同一「条目 + 尺寸」在不同系列会各下一次，引用虽然同名，
 *    但只有下过的那个系列才有这个文件。用一张全局 map 会让「A 系列下成功、
 *    B 系列下失败」的季也带上引用，最终被服务端整次拒绝。
 */
export function applyImagePicks(params: {
	input: BangumiApplyInput;
	preview: BangumiPreviewResult;
	picks: Record<string, ImagePick[]>;
	current: BangumiCurrentSnapshot;
	/** 系列 id → 该系列本次下载得到的「远程项键 → 引用名」 */
	downloaded: Map<string, Map<string, string>>;
	/** 节点键 → 所属系列：主节点是主系列，季节点是季自己的系列 */
	seriesIdOf: (nodeKey: string) => string;
}): { input: BangumiApplyInput; unresolved: ImagePick[] } {
	const { preview, picks, current, downloaded, seriesIdOf } = params;
	// 浅拷贝两层：`series`、每个成员与每个季项都要独立，避免写回源对象
	const input: BangumiApplyInput = {
		...params.input,
		...(params.input.series ? { series: { ...params.input.series } } : {}),
		...(params.input.memberSeries
			? { memberSeries: params.input.memberSeries.map((member) => ({ ...member })) }
			: {}),
		...(params.input.seasons ? { seasons: params.input.seasons.map((item) => ({ ...item })) } : {}),
	};
	// 同一远程项可能被多个节点选中：失败时只提示一次，不然第 2 步会列出重复的行
	const unresolved = new Map<string, ImagePick>();
	/** 查某个节点这一轮的下载结果：没下过就是空表，远程项全部记为未解析 */
	const downloadsOf = (nodeKey: string) => downloaded.get(seriesIdOf(nodeKey)) ?? new Map<string, string>();

	/** 成员系列节点没有现成条目时补一条：图集要写进成员自己的库文件 */
	const memberInputOf = (seriesId: string) => {
		const list = (input.memberSeries ??= []);
		let item = list.find((entry) => entry.seriesId === seriesId);
		if (!item) {
			item = { seriesId };
			list.push(item);
		}
		return item;
	};

	// 各系列主节点：主系列写 `series.images`，成员系列写 `memberSeries[].images`
	for (const [nodeKey, nodePicks] of Object.entries(picks)) {
		if (!isSeriesImageNode(nodeKey) || !nodePicks.length) {
			continue;
		}
		const resolved = resolvePicks(nodePicks, downloadsOf(nodeKey));
		for (const pick of resolved.unresolved) {
			unresolved.set(pick.key, pick);
		}
		if (!resolved.refs.length) {
			continue;
		}
		const seriesId = seriesIdOfImageNode(nodeKey);
		if (!seriesId) {
			if (!sameRefs(resolved.refs, current.series.images)) {
				input.series = { ...(input.series ?? {}), images: resolved.refs };
			}
			continue;
		}
		const existing = current.members?.find((member) => member.seriesId === seriesId)?.images ?? [];
		if (sameRefs(resolved.refs, existing)) {
			continue;
		}
		memberInputOf(seriesId).images = resolved.refs;
	}

	for (const season of preview.seasons) {
		const seasonPicks = picks[season.seasonId] ?? [];
		if (!seasonPicks.length) {
			continue;
		}
		const resolved = resolvePicks(seasonPicks, downloadsOf(season.seasonId));
		for (const pick of resolved.unresolved) {
			unresolved.set(pick.key, pick);
		}
		if (!resolved.refs.length) {
			continue;
		}
		const existing = current.seasons.find((item) => item.seasonId === season.seasonId);
		if (sameRefs(resolved.refs, existing?.images ?? [])) {
			continue;
		}
		const seasons = (input.seasons ??= []);
		let item = seasons.find((entry) => entry.seasonId === season.seasonId);
		if (!item) {
			item = { seasonId: season.seasonId };
			seasons.push(item);
		}
		item.images = resolved.refs;
	}

	return { input, unresolved: [...unresolved.values()] };
}
