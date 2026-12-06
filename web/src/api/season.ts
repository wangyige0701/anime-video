import type { Season } from '~types/videos';
import { AxiosRequest } from 'axios-useful';
import { ServerRoot } from '~shared/server-route-config';
import { API } from '@/api';

/**
 * 获取系列的所有季
 * @param seriesId 系列ID
 */
export function getSeasons(seriesId: string) {
	return API.get<any, Season[]>(`${ServerRoot.DATA}/seasons/${seriesId}`, {
		retry: {
			count: 2,
			delay: 500,
		},
	});
}

/**
 * 获取季详情
 * @param seasonId 季ID
 */
export function getSeasonById(seasonId: string) {
	return API.get<any, Season>(`${ServerRoot.DATA}/season/${seasonId}`, {
		retry: {
			count: 2,
			delay: 500,
		},
	});
}

export function updateSeasonSort(seasonId: string, sort: number) {
	return API.put<any, null>(
		`${ServerRoot.DATA}/season/${seasonId}/sort`,
		{ sort },
		{
			single: {
				type: AxiosRequest.Single.PREV,
			},
		},
	);
}

/** 更新季标题；空字符串表示恢复默认标题（季目录名），返回值为实际标题 */
export function updateSeasonTitle(seasonId: string, title: string) {
	return API.put<any, string>(
		`${ServerRoot.DATA}/season/${seasonId}/title`,
		{ title },
		{
			single: {
				type: AxiosRequest.Single.PREV,
			},
		},
	);
}

/** 季资料覆盖参数：全部可选，只写传入项；`date: null` 表示清除上线时间 */
export interface SeasonProfilePatch {
	title?: string;
	description?: string;
	date?: { year: number; month: number } | null;
	types?: number[];
	status?: number;
	subjectIds?: number[];
}

/**
 * 覆盖季资料；返回完整季 DTO，调用方整体替换本地字段。
 *
 * 与单字段端点不同：同步确认页是一次原子提交，逐字段请求会出现「写了一半」的中间态。
 */
export function updateSeasonProfile(seasonId: string, patch: SeasonProfilePatch) {
	return API.put<any, Season>(`${ServerRoot.DATA}/season/${seasonId}/profile`, patch, {
		single: {
			type: AxiosRequest.Single.PREV,
		},
	});
}

/** 设置条目归属（是否独立、未独立时并入哪个季） */
export function updateSeasonEntry(seasonId: string, entry: { asEntry: boolean; hostSeasonId?: string }) {
	return API.put<any, Season>(`${ServerRoot.DATA}/season/${seasonId}/entry`, entry, {
		single: {
			type: AxiosRequest.Single.PREV,
		},
	});
}

/** 覆盖季图集（`.img/` 引用数组，空数组 = 解绑） */
export function updateSeasonImages(seasonId: string, images: string[]) {
	return API.put<any, Season>(`${ServerRoot.DATA}/season/${seasonId}/images`, { images });
}
