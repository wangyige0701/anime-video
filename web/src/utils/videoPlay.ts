import type { VideoPlayData } from '@/@types/video';
import type { Episode } from '@/data/episode';

/**
 * 播放一集需要的身份。
 *
 * 只取展示字段（id 与标题），不接收 `Series` / `Season` 领域对象：季详情页的「所属系列」
 * 是主系列，但它的 id 与标题分别来自季的 `seriesId` 与已加载的主系列，构造不成一个
 * 完整的 `Series`；用结构类型让两个页面都能直接给出自己手里的值。
 */
export interface VideoPlaySource {
	series: { id: string; title: string };
	season: { id: string; title: string };
	episode: Episode;
}

/**
 * 详情页交给 `VideoBox.openAndPlay()` 的播放数据。
 *
 * 系列详情页与季详情页的点击入口只差「这是哪个系列的哪一季」，字段映射与空值回落
 * 完全一样；写两份的后果是改一个字段要同时改两处，漏一处就出现「季页标题空了」这类
 * 只在一条路径上犯的病。
 *
 * 空值回落保持原行为：标题缺失给空串（播放器按空标题处理），`episodeId` 由调用方
 * 保证非空——两页都在调用前判过 `episode.id`。
 */
export function createVideoPlayData(source: VideoPlaySource): VideoPlayData {
	const { series, season, episode } = source;
	return {
		seriesTitle: series.title || '',
		seriesId: series.id || '',
		seasonTitle: season.title || '',
		seasonId: season.id || '',
		episodeTitle: episode.title || '',
		episodeId: episode.id,
		episodeKind: episode.kind,
		videoPath: episode.path || '',
	};
}
