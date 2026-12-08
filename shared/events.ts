/**
 * SSE 事件名。
 *
 * 一条 `/data/events` 连接承载多种单向通知：服务端按名字写 `event: <name>`，前端按同名
 * 监听。名字与「有哪些类型」都放 shared —— 前后端各写一份字符串迟早会打错，新增类型
 * 也容易只改一边。
 */

export const EVENT_NAMES = {
	/** 系统信息采样，载荷 `{ type: 'system' | 'error', data }`，成功时 data 是响应外壳 */
	systemInfo: 'system',
	/** 匹配检索进度，载荷 `{ seriesId, progress }`；`progress` 为 null 表示已结束 */
	bangumiMatchProgress: 'bangumi.match.progress',
	/**
	 * 下载任务进度，载荷是单条任务的快照（`taskId` / `state` / `progress` / `title` / `message`）。
	 *
	 * 发单条而不是全量列表：前端首次 `GET /data/downloads` 拿全量，之后按 `taskId` 合并，
	 * 一个任务的状态变化不会把整张表重传一遍。
	 */
	downloadProgress: 'download.progress',
} as const;

export type EventName = (typeof EVENT_NAMES)[keyof typeof EVENT_NAMES];

/**
 * 服务端推送的全部事件类型。
 *
 * 新增事件必须加到这里：`/data/events` 按这张表逐类型订阅，漏了就不会出现在连接上。
 */
export const EVENT_TYPES: readonly EventName[] = [
	EVENT_NAMES.systemInfo,
	EVENT_NAMES.bangumiMatchProgress,
	EVENT_NAMES.downloadProgress,
];
