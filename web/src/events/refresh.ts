import type { Series } from '@/data/series';
import mitt from 'mitt';

type RefreshEvents = {
	series: Series[];
	/**
	 * 详情页刷新完成。
	 *
	 * `refreshSeries()` 会先删掉系列/季/集的缓存再重拉，页面手里那个实例不会跟着变，
	 * 接口返回成功不等于界面已更新。页面监听这里，按 `seriesId` 自己重取一次。
	 */
	refreshed: { seriesId: string };
};

export const refreshEmitter = mitt<RefreshEvents>();
