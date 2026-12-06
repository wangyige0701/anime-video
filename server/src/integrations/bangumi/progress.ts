/**
 * 一次匹配的检索进度。
 *
 * `match` 是同步请求：搜索、模型挑选都在同一个响应里完成，慢的时候能到十几秒，
 * 前端只有一整块 loading，看不到「查到第几页」。这里用进程内状态表拼出中间快照，
 * 每变一次就广播到统一事件连接（`EVENT_NAMES.bangumiMatchProgress`）；`match` 结束时
 * 推一条 `progress: null` 并清除，不做历史。
 *
 * 取舍：
 * - **不做队列**：同系列的重复 match 由前端单请求策略保证不会并发，
 *   万一并发，`begin` 直接覆盖旧状态，读到的永远是最近一次，不会串味。
 * - **不做持久化**：进度只在内存里活一次请求，进程重启即失效，不落盘。
 * - **不记录提示词**：只有关键词与页数，没有用户写的说明正文。
 */
import { EVENT_NAMES } from '~shared/events';
import { eventBus } from '~server/src/event/bus';

export interface SearchKeywordProgress {
	keyword: string;
	/** 已完成的页数；0 表示第一页还没回来 */
	donePages: number;
	/** 本次配置的总页数 */
	pages: number;
	/** 该关键词已取回的条数 */
	rows: number;
	/** 是否已经查完（取满 total、末页或页数用完） */
	done: boolean;
}

export interface SearchProgressSnapshot {
	pages: number;
	keywords: SearchKeywordProgress[];
	/** 所有关键词累计取回的条数，去重前的原始量 */
	rows: number;
	/** `search`：还在查 Bangumi；`model`：搜索完成，正在让模型挑选 */
	phase: 'search' | 'model';
	startedAt: number;
	updatedAt: number;
}

/** 编排层发出的进度事件；与存储解耦，方便单测直接喂事件 */
export type SearchProgressEvent =
	| { type: 'begin'; pages: number; keywords: string[] }
	| { type: 'page'; keyword: string; donePages: number; rows: number; done: boolean }
	| { type: 'model' };

const store = new Map<string, SearchProgressSnapshot>();

/** 开始一次匹配：重置该系列的状态，并登记要查的关键词 */
export function beginSearchProgress(seriesId: string, pages: number, keywords: string[]) {
	const now = Date.now();
	store.set(seriesId, {
		pages,
		keywords: keywords.map((keyword) => ({ keyword, donePages: 0, pages, rows: 0, done: false })),
		rows: 0,
		phase: 'search',
		startedAt: now,
		updatedAt: now,
	});
}

/**
 * 某个关键词查完一页。
 *
 * 关键词之间是并行跑的，事件顺序不固定，所以按关键词名定位而不是按索引。
 * 找不到对应关键词（理论上不会发生）时忽略，不让进度更新影响主流程。
 */
export function advanceSearchProgress(
	seriesId: string,
	keyword: string,
	donePages: number,
	rows: number,
	done: boolean,
) {
	const snapshot = store.get(seriesId);
	if (!snapshot) {
		return;
	}
	const entry = snapshot.keywords.find((item) => item.keyword === keyword);
	if (!entry) {
		return;
	}
	entry.donePages = donePages;
	entry.rows = rows;
	entry.done = done;
	snapshot.rows = snapshot.keywords.reduce((total, item) => total + item.rows, 0);
	snapshot.updatedAt = Date.now();
}

/** 搜索阶段结束，进入模型挑选；此时前端应把文案从「第几页」换成「正在挑选」 */
export function switchSearchProgressToModel(seriesId: string) {
	const snapshot = store.get(seriesId);
	if (!snapshot) {
		return;
	}
	snapshot.phase = 'model';
	snapshot.updatedAt = Date.now();
}

/**
 * 读取快照（副本）。
 *
 * 必须返回深拷贝：广播出去的是普通对象，若直接给内部引用，任何一端的修改都会串回
 * 状态表；快照是「某一瞬间的样子」，不该和后续更新共享对象。
 */
export function readSearchProgress(seriesId: string): SearchProgressSnapshot | null {
	const snapshot = store.get(seriesId);
	if (!snapshot) {
		return null;
	}
	return {
		...snapshot,
		keywords: snapshot.keywords.map((item) => ({ ...item })),
	};
}

/** 请求结束（成功或失败）都要清掉，避免前端拿到过期进度 */
export function clearSearchProgress(seriesId: string) {
	store.delete(seriesId);
	// 结束也要推一次：前端据此收起「正在查询第几页」，不必等下一次匹配
	eventBus.emit(EVENT_NAMES.bangumiMatchProgress, { seriesId, progress: null });
}

/**
 * 把事件写进状态表并推给订阅者。
 *
 * 状态表负责「拼完整快照」（前端不自己拼），总线负责「送到那条唯一的 SSE 连接」。
 * 推的是快照而不是原始事件：前端只需按 `seriesId` 过滤，不必维护关键词列表。
 */
export function recordSearchProgress(seriesId: string, event: SearchProgressEvent) {
	if (event.type === 'begin') {
		beginSearchProgress(seriesId, event.pages, event.keywords);
	} else if (event.type === 'model') {
		switchSearchProgressToModel(seriesId);
	} else {
		advanceSearchProgress(seriesId, event.keyword, event.donePages, event.rows, event.done);
	}
	eventBus.emit(EVENT_NAMES.bangumiMatchProgress, { seriesId, progress: readSearchProgress(seriesId) });
}
