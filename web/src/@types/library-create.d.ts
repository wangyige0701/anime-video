/**
 * 新建系列 / 新建季的入参与结果。
 *
 * 与服务端 `server/src/library/create.ts`、`server/src/schema/library-create.ts` 对应。
 * 目录名这里不做校验：名称策略（NFKC、非法字符、保留名、结尾点）只在服务端实现，
 * 前端只负责「自动填充时先洗一遍」，最终判定始终由服务端给出可读报错。
 */
import type { Series } from '~types/videos';
import type { BangumiImageSize } from './bangumi-sync';

/** 允许根目录选项：提交只用 `index`，`path` 仅用于路径预览 */
export interface LibraryRootOption {
	index: number;
	path: string;
}

/** 根目录下已有的一个系列：新建抽屉可以选它来加一季，而不是建一个撞名的新系列 */
export interface LibrarySeriesOption {
	id: string;
	/** 系列目录名（不可改名，也是判重依据） */
	name: string;
	title: string;
	path: string;
	/** 已有季的目录名：新建季时判重，同时是「并入现有季」的候选 */
	seasons: Array<{ id: string; name: string; title: string }>;
}

/**
 * 根目录下的目录现状。
 *
 * `directories` 含**还没被扫描成系列**的普通目录：新建系列一样会撞名，
 * 只查系列列表会漏报，用户点了「创建」才看到 409。
 */
export interface LibraryRootEntries {
	directories: string[];
	series: LibrarySeriesOption[];
}

export interface CreateProfileInput {
	title?: string;
	description?: string;
	date?: { year: number; month: number } | null;
	types?: number[];
	status?: number;
}

export interface CreateEntryInput {
	asEntry: boolean;
	/** `asEntry=true` 时服务端忽略并清空 */
	hostSeasonId?: string;
}

export interface SeasonCreateInput {
	directoryName: string;
	/** 新建季允许为空：有些 OVA 在 Bangumi 没有独立条目 */
	subjectIds: number[];
	profile?: CreateProfileInput;
	entry?: CreateEntryInput;
	/** 顺序即季图集顺序；空数组表示不下载 */
	imageSizes?: BangumiImageSize[];
	/** 复用该系列 .img 里的已有图片（新建季时用）；顺序即追加顺序 */
	imageRefs?: string[];
}

export interface SeriesCreateInput {
	/** 允许根目录在 `GET /data/library/roots` 里的下标 */
	rootIndex: number;
	directoryName: string;
	season: SeasonCreateInput;
	/** 缺省复制首季资料 */
	seriesProfile?: CreateProfileInput;
}

/** 新建季额外带 `seriesId` */
export type SeasonCreateRequest = SeasonCreateInput & { seriesId: string };

/**
 * 创建结果。
 *
 * 直接返回服务端的系列 / 季 DTO：调用方拿 id 跳详情页、拿 `warnings` 提示
 * 「封面没下载下来」这类不阻断创建的问题，不需要再猜一次结构。
 */
export interface CreateEntryResult {
	series: Series;
	season: Series['seasons'][number];
	warnings: string[];
}
