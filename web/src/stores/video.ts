import type { SeriesQuery } from '@/utils/seriesQuery';
import { Series } from '@/data/series';

export const useVideoStore = defineStore('video', () => {
	/** 全量系列数据是否正在请求，首屏遮罩依赖它 */
	const loading = computed(() => Series.isLoading);
	/** 全量系列数据是否已经完成初始化 */
	const initialized = computed(() => Series.isInitialized);
	/** 上一次全量初始化是否失败（失败后 initialized 仍为 false，可再次 initialize 重试） */
	const loadFailed = computed(() => Series.hasInitError);

	/**
	 * 当前详情页声明的刷新目标系列。
	 *
	 * 全局刷新按钮不能直接用 `playerStore.seriesId`：季详情页的播放记录挂在**主系列**上，
	 * 而它展示的季可能属于被合并进来的成员系列。按播放作用域去刷新，扫的是另一个目录
	 * （表现为「点了刷新，这一季没有任何变化」）。页面自己知道该刷哪个系列，进页面时声明。
	 */
	const refreshTargetId = ref('');
	function setRefreshTarget(seriesId: string) {
		refreshTargetId.value = seriesId;
	}

	async function initialize() {
		return await Series.initialized();
	}

	async function getSeriesDetail(seriesId: string) {
		return await Series.getSeriesDetail(seriesId);
	}

	async function refresh() {
		return await Series.refresh();
	}

	async function refreshSeries(seriesId: string) {
		return await Series.refreshSeries(seriesId);
	}

	async function pagination(page: number, pageSize: number, keyword?: string, query?: Partial<SeriesQuery>) {
		return await Series.getSeriesByPage(page, pageSize, keyword, query);
	}

	/**
	 * 获取全部系列，供时间轴等需要完整数据范围的组件使用。
	 */
	async function all() {
		return await Series.getAllSeries();
	}

	/**
	 * 按过滤条件与排序方式获取完整列表（不分页）。
	 */
	async function query(keyword?: string, query?: Partial<SeriesQuery>) {
		return await Series.querySeries(keyword, query);
	}

	return {
		loading,
		initialized,
		loadFailed,
		refreshTargetId,
		setRefreshTarget,
		initialize,
		getSeriesDetail,
		refresh,
		refreshSeries,
		pagination,
		all,
		query,
	};
});
