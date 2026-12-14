/**
 * 视频系列
 */
import type { EpisodeKind } from '../shared/episode-kind';

export interface Series {
	id: string;
	/**
	 * 视频系列根目录路径
	 */
	path: string;
	/**
	 * 视频系列目录名，不可修改
	 */
	name: string;
	/**
	 * 视频系列标题，默认为系列目录名称，可手动修改
	 */
	title: string;
	/**
	 * 视频系列图片路径数组，默认为空，可手动添加。
	 *
	 * 存储数据结构如下：
	 * - path 图片引用，形如 `.img/cover.jpg`（相对系列目录），解析时拼成绝对路径
	 * - sort 图片排序, 从 1 开始
	 *
	 * 读取时解析为图片完整路径的数组；图片文件统一放在 `<系列>/.img/`。
	 */
	images: string[];
	/**
	 * 视频系列季数组
	 */
	seasons: Season[];
	/**
	 * 可手动添加的描述信息
	 */
	description: string;
	/**
	 * 视频系列日期，默认为空，可手动添加。
	 */
	date: [year?: number, month?: number];
	/**
	 * 视频系列类型数组，默认为空，可手动添加。
	 */
	types: number[];
	/**
	 * 主季 id：系列展示字段的来源季，空串表示没有主季。
	 *
	 * 系列自身的标题/简介/日期/类型/状态只是默认值，读取时由主季逐字段投影覆盖
	 * （见 `server/data/main-season.ts`）。这里**只存指针**，同步与切换都不改写系列字段，
	 * 因此删除主季时清空该指针，系列自动恢复原数据。
	 */
	mainSeasonId: string;
	/**
	 * 视频系列状态，默认为 0，即没有设置状态。
	 */
	status: number;
	/**
	 * 已并入当前系列（作为主系列）的其它系列 id 数组，默认为空。
	 *
	 * 合并关系只记录在主系列上，被合并系列自身不保存反向引用，避免两处数据不同步。
	 * 数组顺序即叠层顺序，也是详情页季分组的拼接顺序。
	 *
	 * 约束：一个系列要么是主系列（持有合并成员），要么是某个主系列的成员，不能同时成立，
	 * 也不允许链式合并，因此成员系列自身的该字段恒为空数组。
	 */
	mergedIds: string[];
	/**
	 * 合并组内季的最终顺序，元素为季 id，默认为空。
	 *
	 * 只在作为主系列（`mergedIds` 非空）时才有意义：跨系列拖动季无法用单个系列内部的
	 * `sort` 表达，因此顺序单独记录在主系列上，不修改任何季的归属。
	 *
	 * 数组记录的是「用户定义过的顺序」：没有出现在其中的季按「主系列在前、成员按
	 * `mergedIds` 顺序」的默认顺序追加在末尾，因此后加入合并的系列不需要迁移数据。
	 */
	mergedSeasonOrder: string[];
	/**
	 * 系列详情页可见图片的最终顺序（系列图 + 各季图 + 合并成员图），默认为空。
	 *
	 * **存储**为图序键 `"<idPrefix>/<系列目录名>/<图片引用名>"`（换机器不失效），
	 * **DTO** 输出绝对路径（由数据层编解码）。
	 * 未出现在其中的图片按默认顺序追加在末尾。
	 */
	mergedImageOrder: string[];
}

/**
 * 系列摘要，不含季与集。
 *
 * 列表页与合并接口只需要系列自身字段，季与集按需单独请求。
 */
export type SeriesSummary = Omit<Series, 'seasons'>;

/**
 * 合并或脱离后的返回结果。
 *
 * `main` 是合并后的主系列；`member` 仅合并时有值，是被并入的系列（其自身的合并成员已被展平转移）。
 */
export interface SeriesMergeResult {
	main: SeriesSummary;
	member?: SeriesSummary;
}

export type SeriesImagesStoreStruct = Array<{
	/**
	 * 图片路径，储存时只记录文件名（包含扩展名）
	 */
	path: string;
	sort: number;
}>;

/**
 * 库迁移产出的 id 映射（`<库根>/.data/idmap.json`）。
 *
 * 只含哈希：不含路径与文件名，可以安全地经 `GET /data/library/id-map` 下发给前端，
 * 用于把本地历史/收藏/进度重映射到新 id。
 */
export interface LibraryIdMap {
	generatedAt: string;
	series: Record<string, string>;
	seasons: Record<string, string>;
	episodes: Record<string, string>;
}

/**
 * 图片库中的一个文件及其引用情况（`GET /data/series/:seriesId/images`）。
 *
 * `name` 是相对系列目录的引用名（`.img/x.jpg`），前端据此调用 add/remove/set。
 */
export interface SeriesImageFile {
	name: string;
	/** 文件字节数 */
	size: number;
	/** 是否被系列自己的图集引用 */
	usedBySeries: boolean;
	/** 系列图集里的排序值；未被系列引用时为 null */
	seriesSort: number | null;
	/** 被哪些季引用，以及在该季图集里的排序值 */
	usedBySeasons: Array<{ seasonId: string; sort: number }>;
}

/**
 * 一张零引用图片（`GET /data/images/unused`）。
 *
 * 「零引用」= 系列图集与所有季图集都没提到它。删除入口只接受这份清单里的条目，
 * 服务端会按系列 id + 引用名逐项复核，客户端给不出任意路径。
 */
export interface ImagePruneItem {
	seriesId: string;
	/** 系列标题（列表按它分组，比目录名可读） */
	seriesTitle: string;
	/** `.img/<文件名>` */
	name: string;
	size: number;
	/** 文件修改时间（毫秒时间戳） */
	modifiedAt: number;
	/**
	 * 十分钟内新建：可能是「先落文件、再写图集」的中间态，只展示不删除。
	 */
	protected: boolean;
}

/** 零引用图片扫描结果 */
export interface ImagePruneScan {
	/** 扫描时间（毫秒时间戳） */
	scannedAt: number;
	/** `.img` 里的图片总数 */
	total: number;
	/** 其中被引用的数量 */
	referenced: number;
	/** 可清理项的总字节数（不含 `protected`） */
	unusedBytes: number;
	items: ImagePruneItem[];
}

/** 一次清理任务的过程快照（`GET /data/images/unused/prune/:jobId`） */
export interface ImagePruneJob {
	id: string;
	state: 'running' | 'done';
	total: number;
	done: number;
	/**
	 * 已删除的项：系列 id + `.img/` 引用名。
	 *
	 * 不能只回文件名——不同系列可以有同名文件，前端按名字摘行会把另一系列的
	 * 同名列也一起删掉，`total` 也会多减。
	 */
	deleted: Array<{ seriesId: string; name: string }>;
	/** 跳过项与原因（期间被引用、文件已不在、刚创建……） */
	failed: Array<{ seriesId: string; name: string; message: string }>;
}

/**
 * 列表接口的一项：系列摘要 + 轻量季摘要。
 *
 * 季摘要字段**刻意不叫 `seasons`**：详情 DTO 的 `seasons` 是完整季（含 episodes），
 * 同名会让「顺手拿来构造 Season 实例」变成静默 bug。需要 Season 时必须走详情/季详情接口。
 */
export interface SeriesIndexItem extends SeriesSummary {
	seasonEntries: SeasonIndexItem[];
}

/**
 * 库文件（`.data/library.json`）中系列的存储形状。
 *
 * 与 DTO `Series` 的差异只有两处：
 * - **不含 `path`**：绝对路径由「库根 + 系列目录名」派生，配置里不出现绝对路径；
 * - `images` 存引用名与排序，不存绝对路径。
 *
 * 该类型同时被 `library/file.ts`（编码层）与 `data/series.ts`（业务层）引用，
 * 放在共享 `types/` 里避免两者互相 import 形成环。
 */
export type SeriesStoreStruct = Omit<Series, 'path' | 'images' | 'seasons'> & {
	images: SeriesImagesStoreStruct;
	seasons: SeasonStoreStruct[];
};

/**
 * 季
 */
export interface Season {
	id: string;
	/**
	 * 季排序, 从 1 开始
	 */
	sort: number;
	/**
	 * 季目录路径，存储时只存储目录名，解析时会手动拼接完整路径
	 */
	path: string;
	/**
	 * 季标题，默认为季文件名，可手动修改
	 */
	title: string;
	episodes: Episode[];

	/* ---- 季级独立元数据（全部可选存在于配置中，读取时补默认值） ---- */

	/**
	 * 季简介，空串表示未填写。
	 */
	description: string;
	/**
	 * 季上线时间，空数组表示未设置。
	 */
	date: [year?: number, month?: number];
	/**
	 * 季类型，复用 `shared/series-types` 的 id。
	 */
	types: number[];
	/**
	 * 季状态，复用 `shared/series-status` 的可写值，0 表示未设置。
	 */
	status: number;
	/**
	 * 季图集：图片库中的有序引用数组（对外是绝对路径），空数组表示未绑定。
	 *
	 * 与 `Series.images` 同构（path + sort），支持多张；首页季卡片只取首张。
	 */
	images: string[];
	/**
	 * 绑定的 Bangumi 条目 id 列表（有序，首个为主条目）。
	 *
	 * 用数组而不是单值：一个季可能对应 split cour 的两个条目。空数组 = 未绑定。
	 */
	subjectIds: number[];
	/**
	 * 是否作为独立条目展示。
	 *
	 * 字段缺省时按 `subjectIds` 非空派生，派生只发生在读取层一处，调用方只读该字段。
	 */
	asEntry: boolean;
	/**
	 * 未独立时并入的目标季 id；空串表示并入系列条目。
	 *
	 * 非空且不是同系列独立季 id 时按空串处理（归一化在读取层与写入校验各做一次）。
	 */
	hostSeasonId: string;
	/**
	 * 所属系列 id（**DTO 字段，不落盘**，读取时由父系列派生）。
	 *
	 * 季详情页用它做面包屑、`markViewed(seriesId)`、回落系列首图。
	 */
	seriesId: string;
	/**
	 * 空集占位：Bangumi 里存在、本地还没有文件的集。
	 *
	 * 只由「条目剧集」派生，不猜集数；一旦对应集号的文件出现（上传 / 下载入库 / 手工拷入），
	 * 这条占位就会被扫描清掉。排序与渲染按 `number` 与真实集混排。
	 */
	slots: SeasonSlot[];
}

/**
 * 空集占位。
 *
 * `number` 是季内的集号，来自 Bangumi 剧集的 `sort`（split cour 跨条目时连续递推），
 * 也是占位落位时文件名的唯一依据：文件名由这里生成，所以绑定结果可校验、不会错位。
 */
export interface SeasonSlot {
	/** 稳定 id：`slot-<number>`，与文件名派生的集 id 不会撞车 */
	id: string;
	/** 季内集号（Bangumi 的 sort；第 0 话为 0） */
	number: number;
	/** 官方标题（`name_cn || name`），空串表示官方也没给 */
	title: string;
	/** 正片 / 特别篇；当前只给正片占位 */
	kind: EpisodeKind;
}

/**
 * 库文件中季的存储形状。
 *
 * 与 DTO 的差异：`images` 存图片引用与排序（不存绝对路径），`seriesId` 是派生字段不落盘；
 * `dismissedSlots` 记录「用户删掉的占位集号」，只落盘、不出现在 DTO 里——再同步时不能把
 * 用户明确删掉的占位又补回来。
 */
export type SeasonStoreStruct = Omit<Season, 'images' | 'seriesId' | 'slots'> & {
	images: SeriesImagesStoreStruct;
	slots: SeasonSlot[];
	/** 已删除的占位集号：同步时跳过，避免「删了又回来」 */
	dismissedSlots: number[];
};

/**
 * 首页条目所需的季摘要：不含 episodes，字段与 Season 对齐。
 */
export interface SeasonIndexItem {
	id: string;
	seriesId: string;
	seriesTitle: string;
	sort: number;
	title: string;
	description: string;
	date: [year?: number, month?: number];
	types: number[];
	status: number;
	/** 首图绝对路径（= images[0]），列表只带这一张，不传整个图集 */
	cover: string;
	/** 图集张数，用于卡片角标与「还有 N 张」提示 */
	imageCount: number;
	subjectIds: number[];
	asEntry: boolean;
	hostSeasonId: string;
}

/**
 * 集
 */
export interface Episode {
	id: string;
	/**
	 * 集排序, 从 1 开始
	 */
	sort: number;
	/** 官方或手动设置的集数数字，可为 0 或小数；缺省时界面只显示季内序号 */
	episodeNumber?: number;
	/**
	 * 合并集的结束集号。
	 *
	 * 一个文件装了连续几集时（`01-03.mp4`），`episodeNumber` 记起始集号，这里记最后一集，
	 * 界面显示成「第 1-3 集」。缺省、或小于等于 `episodeNumber` 都表示单集。
	 *
	 * 只有同步 Bangumi 会写它：合并是模型判定的结果，手动输入的是单值，没有区间可言。
	 */
	episodeNumberEnd?: number;
	/**
	 * 集文件路径，存储时只存储文件名（包含扩展名），解析时会手动拼接完整路径
	 */
	path: string;
	/**
	 * 集文件扩展名
	 */
	extension: string;
	/**
	 * 集标题，默认为集文件名(不包含扩展名)，可手动修改
	 */
	title: string;
	/**
	 * 集类型：正片或特别篇
	 *
	 * 历史数据可能没有该字段，读取时按 `main` 处理；同步 Bangumi 时会按官方剧集类型写入。
	 */
	kind: EpisodeKind;
	/**
	 * 片源标识，形如 `mikan:<infohash>`；空串表示未知（本地导入或手动拷贝）。
	 *
	 * 只用于追溯与换源去重（同一 infohash 不重复下载），播放/排序/同步都不依赖它。
	 */
	sourceId: string;
}
