/**
 * 写操作的限流边界。
 *
 * 这些动作的共同点是**一次点击会产生不可忽略的副作用**：拉远端、写磁盘、建目录。
 * 上限放在共享层，服务端拦截与前端提示用同一份数字，避免「页面说还能点、服务端却 429」。
 *
 * 窗口统一 10 分钟：
 * - 太短会误伤正常调整（连续建两季、补几张封面）；
 * - 太长等于把上限变成「一天能建几个」。10 分钟足以拦住脚本与手滑。
 *
 * 限流只是**兜底**，不是配额：真正的并发约束在各自的实现里（图片串行、上传分片），
 * 这里只保证「同一个动作不会被无限重复触发」。
 */

/** 计数窗口 */
export const RATE_WINDOW_MS = 10 * 60 * 1000;

/**
 * 每个动作在一个窗口内的上限。
 *
 * 取值来自设计 `04` 第八节；新增写接口时**必须**在这里登记，否则默认不限流。
 */
export const RATE_LIMITS = {
	/** 新建系列 / 新建季 */
	createSeries: 10,
	createSeason: 10,
	/**
	 * 创建上传会话。
	 *
	 * 一个文件一个会话：图片批量上传一次最多 20 张（`imageUploadCompleteSchema` 的上限），
	 * 一整个批次就该在一个窗口里过完，所以留 40——20 张图 + 若干视频，再拦脚本与手滑。
	 */
	uploadSession: 40,
	/** 批量下载 Bangumi 封面 */
	imageDownload: 30,
	/** 创建抽屉的候选检索（一次可能翻 5 页） */
	bangumiSearch: 40,
	/** 创建下载任务（蜜柑 → 下载器） */
	downloadTask: 20,
	/** 资源搜索与磁力解析（一次点击可能连开几次：搜索、翻关键词、解析） */
	sourceSearch: 40,
	/** 按 Bangumi 条目补空集占位（要拉条目剧集，一次新建季会自动触发一次） */
	seasonSlots: 30,
	/**
	 * 零引用图片清理。
	 *
	 * 一次扫描 + 一次确认是正常节奏；留 6 次是为了容错（扫描后改了图集、需要重来一遍）。
	 * 删除本身会写盘，不能被脚本刷成高频 IO。
	 */
	imagePrune: 6,
} as const;

export type RateAction = keyof typeof RATE_LIMITS;

/** 动作的中文名，用于 429 文案：「新建系列过于频繁」比「rate limited」可读 */
export const RATE_ACTION_LABELS: Record<RateAction, string> = {
	createSeries: '新建系列',
	createSeason: '新建季',
	uploadSession: '创建上传会话',
	imageDownload: '下载封面',
	bangumiSearch: '检索条目',
	downloadTask: '创建下载任务',
	sourceSearch: '搜索资源',
	seasonSlots: '补齐空集占位',
	imagePrune: '清理图片',
};
