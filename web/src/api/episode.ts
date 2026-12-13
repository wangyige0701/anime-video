import type { Episode } from '~types/videos';
import type { EpisodeKind } from '~shared/episode-kind';
import type { FinalizeVideoResult } from '@/@types/upload';
import { AxiosRequest } from 'axios-useful';
import { ServerRoot } from '~shared/server-route-config';
import { API } from '@/api';

/**
 * 获取季的所有集
 * @param seasonId 季ID
 */
export function getEpisodes(seasonId: string) {
	return API.get<any, Episode[]>(`${ServerRoot.DATA}/episodes/${seasonId}`, {
		retry: {
			count: 2,
			delay: 500,
		},
	});
}

/**
 * 获取集详情
 * @param episodeId 集ID
 */
export function getEpisodeById(episodeId: string) {
	return API.get<any, Episode>(`${ServerRoot.DATA}/episode/${episodeId}`, {
		retry: {
			count: 2,
			delay: 500,
		},
	});
}

export function updateEpisodeSort(episodeId: string, sort: number) {
	return API.put<any, null>(
		`${ServerRoot.DATA}/episode/${episodeId}/sort`,
		{ sort },
		{
			single: {
				type: AxiosRequest.Single.PREV,
			},
		},
	);
}

/** 设置集数数字；null 清空并回退到当前排序，返回更新后的季内剧集。 */
export function updateEpisodeNumber(episodeId: string, episodeNumber: number | null) {
	return API.put<any, Episode[]>(`${ServerRoot.DATA}/episode/${episodeId}/number`, { episodeNumber });
}

/** 更新集标题；空字符串表示恢复默认标题（文件名去扩展名），返回值为实际标题 */
export function updateEpisodeTitle(episodeId: string, title: string) {
	return API.put<any, string>(
		`${ServerRoot.DATA}/episode/${episodeId}/title`,
		{ title },
		{
			single: {
				type: AxiosRequest.Single.PREV,
			},
		},
	);
}

/** 更新集类型（正片 / 特别篇），返回服务端实际值 */
export function updateEpisodeKind(episodeId: string, kind: EpisodeKind) {
	return API.put<any, EpisodeKind>(
		`${ServerRoot.DATA}/episode/${episodeId}/kind`,
		{ kind },
		{
			single: {
				type: AxiosRequest.Single.PREV,
			},
		},
	);
}

/**
 * 用季目录里已有的文件换源。
 *
 * 外部下载器（迅雷这类不归本服务管）下完的文件只会在季目录里「多出一集」，
 * 没有任务可查；这个接口把它指定成某一集的新片源：旧文件进回收目录、id 迁移、
 * 标题/排序/类型保留。只传文件名，路径由服务端按季拼，客户端给不了任意路径。
 */
export function replaceEpisodeFromSeasonFile(seasonId: string, episodeId: string, name: string) {
	return API.post<any, FinalizeVideoResult>(
		`${ServerRoot.DATA}/season/${seasonId}/episodes/${episodeId}/replace-local`,
		{ name },
		{
			single: {
				type: AxiosRequest.Single.PREV,
			},
		},
	);
}
