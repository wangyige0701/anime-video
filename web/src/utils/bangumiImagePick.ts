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
import type {
	BangumiApplyInput,
	BangumiImageSize,
	BangumiPreviewResult,
	BangumiPreviewSubject,
} from '@/@types/bangumi-sync';
import type { BangumiCurrentSnapshot } from '@/utils/bangumiSync';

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

/** 序列是否一致：同一组引用、同样顺序才算一致 */
export function sameRefs(a: string[], b: string[]) {
	return a.length === b.length && a.every((ref, index) => ref === b[index]);
}

/**
 * 汇总一次批量下载要请求的条目与尺寸。
 *
 * 多个节点可能选了同一条目的同一档（不同季共用封面），请求前必须去重：
 * 服务端按 `subjectIds × sizes` 串行下载，重复项会白下一遍。
 */
export function collectDownloadInput(picksByNode: ImagePick[][]) {
	const subjectIds: number[] = [];
	const sizes: BangumiImageSize[] = [];
	for (const picks of picksByNode) {
		for (const pick of picks) {
			if (pick.source !== 'remote' || pick.subjectId === undefined || !pick.size) {
				continue;
			}
			if (!subjectIds.includes(pick.subjectId)) {
				subjectIds.push(pick.subjectId);
			}
			if (!sizes.includes(pick.size)) {
				sizes.push(pick.size);
			}
		}
	}
	return { subjectIds, sizes };
}

/**
 * 把批量下载的结果整理成「远程项键 → 引用名」。
 *
 * 服务端文件名固定为 `bgm-<subjectId>-<size>.<ext>`，扩展名由嗅探决定，
 * 因此只能按前缀匹配，不能凭提交时的尺寸猜扩展名。
 * `created` 与 `skipped` 都算成功：已入库的图不再下载，但同样可以直接引用。
 */
export function mapDownloadResults(result: { created: string[]; skipped: string[] }) {
	const mapping = new Map<string, string>();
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

/** 节点键：系列主节点固定为 `series`，季节点用季 id */
export const SERIES_IMAGE_NODE = 'series';

/** 某个节点当前的选择（缺省为空数组） */
export function picksOf(map: Record<string, ImagePick[]>, nodeKey: string): ImagePick[] {
	return map[nodeKey] ?? [];
}

/**
 * 把图片选择合并进 `apply` 入参。
 *
 * 两个细节不能省：
 * 1. **只有顺序真的变了才提交**：图片是「覆盖」语义，把没改动的节点也带上，
 *    会让服务端多做一次无意义的图集写入，也让返回的「写入项」虚高。
 * 2. **只有图片变化时也要补出该项**：`buildApplyInput()` 会跳过「除 seasonId 外没内容」
 *    的季，而「只换了一张封面」正是这种情况。
 */
export function applyImagePicks(params: {
	input: BangumiApplyInput;
	preview: BangumiPreviewResult;
	picks: Record<string, ImagePick[]>;
	current: BangumiCurrentSnapshot;
	downloaded: Map<string, string>;
}): { input: BangumiApplyInput; unresolved: ImagePick[] } {
	const { preview, picks, current, downloaded } = params;
	const input = params.input;
	const unresolved: ImagePick[] = [];

	const seriesPicks = picks[SERIES_IMAGE_NODE] ?? [];
	if (seriesPicks.length) {
		const resolved = resolvePicks(seriesPicks, downloaded);
		unresolved.push(...resolved.unresolved);
		if (resolved.refs.length && !sameRefs(resolved.refs, current.series.images)) {
			input.series = { ...(input.series ?? {}), images: resolved.refs };
		}
	}

	for (const season of preview.seasons) {
		const seasonPicks = picks[season.seasonId] ?? [];
		if (!seasonPicks.length) {
			continue;
		}
		const resolved = resolvePicks(seasonPicks, downloaded);
		unresolved.push(...resolved.unresolved);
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

	return { input, unresolved };
}

/** 选择里有远程项（尚未下载）时为 `true`，用于按钮文案与是否需要调用下载接口 */
export function hasRemotePicks(picks: Record<string, ImagePick[]>) {
	return Object.values(picks).some((list) => list.some((pick) => pick.source === 'remote'));
}

/** 选中的图片总张数（按节点求和），用于页脚汇总 */
export function countImagePicks(picks: Record<string, ImagePick[]>) {
	return Object.values(picks).reduce((total, list) => total + list.length, 0);
}
