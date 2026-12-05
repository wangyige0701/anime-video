import type { HistoryEntry } from '@/utils/library';
import { upsertHistoryEntry } from '@/utils/library';
import { LibraryStorage } from '@/utils/libraryStorage';

/**
 * 收藏与浏览历史。
 *
 * 数据全部在本机（`storage/schema.ts` 的 collect_state / history_state），
 * 没有服务端参与，因此 store 直接持有「有序 id 列表」：
 * - 收藏的顺序是用户手动调整的结果，新收藏追加在末尾；
 * - 历史的顺序是浏览时间倒序，同一部动画再次浏览只挪到最前面。
 *
 * 列表里只存 id，系列对象由页面在挂载时按 id 解析：`Series` 的实例缓存是
 * 普通 Map，把它塞进 store 的响应式状态既拿不到失效通知，也会让领域对象被
 * Proxy 包一层。唯一例外是首页「上次浏览」标注，它只需要 `lastViewedId`。
 */
export const useLibraryStore = defineStore('library', () => {
	const collectIds = ref<string[]>([]);
	const history = ref<HistoryEntry[]>([]);
	/** 本地数据是否已经读过一次；为 false 时页面不应把空列表当成「没有收藏」 */
	const ready = ref(false);
	let initializing: Promise<void> | null = null;

	/** 最近一次浏览的系列，首页列表据此标注 */
	const lastViewedId = computed(() => history.value[0]?.seriesId ?? '');
	const collectedIds = computed(() => new Set(collectIds.value));

	function isCollected(seriesId: string) {
		return collectedIds.value.has(seriesId);
	}

	/**
	 * 读取本地数据。
	 *
	 * 并发调用共享同一个 Promise；读取失败按「没有收藏与历史」处理并标记完成，
	 * 否则存储不可用时页面会一直停在加载态。
	 */
	async function initialize() {
		if (ready.value) {
			return;
		}
		initializing ??= (async () => {
			try {
				const [ids, entries] = await Promise.all([
					LibraryStorage.readCollectIds(),
					LibraryStorage.readHistory(),
				]);
				collectIds.value = ids;
				history.value = entries;
			} catch (error) {
				console.warn('[library] 读取收藏与历史失败', error);
			} finally {
				ready.value = true;
			}
		})();
		await initializing;
	}

	/**
	 * 加入收藏。
	 *
	 * 追加在末尾而不是插到最前：用户排过序的列表不该因为一次收藏被整体顶开，
	 * 需要调整位置直接拖动即可。
	 */
	async function addCollect(seriesId: string) {
		if (!seriesId || collectedIds.value.has(seriesId)) {
			return;
		}
		collectIds.value = [...collectIds.value, seriesId];
		await persistCollect();
	}

	async function removeCollect(seriesId: string) {
		await removeCollectMany([seriesId]);
	}

	/**
	 * 批量取消收藏。
	 *
	 * 一次重写整表而不是逐条调用：收藏顺序是整份列表，逐条写会把同一张表
	 * 反复重排 N 次，中间态还可能被并发的读取看到。
	 */
	async function removeCollectMany(seriesIds: readonly string[]) {
		const removing = new Set(seriesIds);
		const next = collectIds.value.filter((id) => !removing.has(id));
		if (next.length === collectIds.value.length) {
			return;
		}
		collectIds.value = next;
		await persistCollect();
	}

	async function toggleCollect(seriesId: string) {
		if (collectedIds.value.has(seriesId)) {
			await removeCollect(seriesId);
			return;
		}
		await addCollect(seriesId);
	}

	/**
	 * 提交拖拽后的新顺序。
	 *
	 * 只接受与当前集合完全一致的一组 id：拖拽库在动画中间可能把数组改到一半，
	 * 缺项或重复时直接忽略，避免一次手滑把收藏写丢。
	 */
	async function reorderCollect(ids: readonly string[]) {
		if (ids.length !== collectIds.value.length) {
			return;
		}
		const current = new Set(collectIds.value);
		if (new Set(ids).size !== ids.length || !ids.every((id) => current.has(id))) {
			return;
		}
		collectIds.value = [...ids];
		await persistCollect();
	}

	/**
	 * 记一次浏览。
	 *
	 * **在某一集真正开始播放时调用**（`player.setVideo()`），而不是详情页加载时：
	 * 打开详情页只是看看信息，不代表看过这部作品。同一次调用里，播放器已经把
	 * 系列 / 季 / 集三级的最近观看写进 `series_state`，这里只补历史顺序。
	 *
	 * 先 `await initialize()`：否则首次启动后立刻点播放时，还在读盘的那次初始化
	 * 会用磁盘上的旧列表覆盖掉刚插入的记录。
	 */
	async function markViewed(seriesId: string) {
		if (!seriesId) {
			return;
		}
		await initialize();
		const viewedAt = Date.now();
		const previous = history.value;
		const next = upsertHistoryEntry(previous, seriesId, viewedAt);
		history.value = next;
		await LibraryStorage.recordHistory(seriesId, viewedAt);
		const kept = new Set(next.map((entry) => entry.seriesId));
		const dropped = previous.filter((entry) => !kept.has(entry.seriesId)).map((entry) => entry.seriesId);
		if (dropped.length > 0) {
			await LibraryStorage.deleteHistory(dropped);
		}
	}

	async function removeHistory(seriesId: string) {
		await removeHistoryMany([seriesId]);
	}

	/** 批量删除浏览记录：内存顺序与存储行一次处理完 */
	async function removeHistoryMany(seriesIds: readonly string[]) {
		const removing = new Set(seriesIds);
		const next = history.value.filter((entry) => !removing.has(entry.seriesId));
		if (next.length === history.value.length) {
			return;
		}
		history.value = next;
		await LibraryStorage.deleteHistory([...removing]);
	}

	async function clearHistory() {
		history.value = [];
		await LibraryStorage.clearHistory();
	}

	async function persistCollect() {
		const success = await LibraryStorage.writeCollect(collectIds.value);
		if (!success) {
			console.warn('[library] 收藏顺序写入失败');
		}
	}

	return {
		collectIds,
		history,
		ready,
		lastViewedId,
		isCollected,
		initialize,
		addCollect,
		removeCollect,
		removeCollectMany,
		toggleCollect,
		reorderCollect,
		markViewed,
		removeHistory,
		removeHistoryMany,
		clearHistory,
	};
});
