import type { Series, SeriesImageFile, SeriesIndexItem, SeriesMergeResult, SeriesSummary } from '~types/videos';
import { AxiosRequest } from 'axios-useful';
import { ServerRoot } from '~shared/server-route-config';
import { API } from '@/api';

/**
 * 获取所有系列信息与季摘要（`seasonEntries`），不包含集信息。
 *
 * 季摘要刻意不叫 `seasons`：它不含 episodes，不能拿来构造 Season 实例。
 */
export function getSeries() {
	return API.get<any, SeriesIndexItem[]>(`${ServerRoot.DATA}/series`, {
		retry: {
			count: 2,
			delay: 500,
		},
	});
}

export function refreshSeries() {
	return API.post<any, SeriesIndexItem[]>(`${ServerRoot.DATA}/series/refresh`, null, {
		single: {
			type: AxiosRequest.Single.PREV,
		},
	});
}

export function refreshSeriesById(seriesId: string) {
	return API.post<any, null>(`${ServerRoot.DATA}/series/refresh/${seriesId}`, null, {
		single: {
			type: AxiosRequest.Single.PREV,
		},
	});
}

export function getSeriesDetail(seriesId: string) {
	return API.get<any, Series>(`${ServerRoot.DATA}/series/${seriesId}`, {
		retry: {
			count: 2,
			delay: 500,
		},
	});
}

/**
 * 把 `memberId` 并入 `mainId`（后者成为主系列）。
 *
 * 返回主系列与被并入系列的摘要：被并入系列可能自带成员，前端的两个实例都要同步。
 */
export function mergeSeries(mainId: string, memberId: string) {
	return API.post<any, SeriesMergeResult>(
		`${ServerRoot.DATA}/series/${mainId}/merge`,
		{ memberId },
		{
			single: {
				type: AxiosRequest.Single.PREV,
			},
		},
	);
}

/** 让 `memberId` 从 `mainId` 的合并组中脱离 */
export function detachSeries(mainId: string, memberId: string) {
	return API.delete<any, SeriesMergeResult>(`${ServerRoot.DATA}/series/${mainId}/merge/${memberId}`, {
		single: {
			type: AxiosRequest.Single.PREV,
		},
	});
}

/**
 * 覆盖合并组内季的最终顺序。
 *
 * 入参是**完整顺序**而不是位置号：跨系列拖动无法表达成「移动到第 N 位」。
 * 返回落库后的顺序（漏传的季会被追加在末尾），调用方用它纠正本地值。
 */
export function updateMergedSeasonOrder(seriesId: string, seasonIds: string[]) {
	return API.put<any, string[]>(
		`${ServerRoot.DATA}/series/${seriesId}/merge/seasons`,
		{ seasonIds },
		{
			single: {
				type: AxiosRequest.Single.PREV,
			},
		},
	);
}

/**
 * 覆盖合并组内图片的最终顺序。
 *
 * 入参为图片绝对路径（与 `series.images` 一致），同上返回落库后的顺序。
 */
export function updateMergedImageOrder(seriesId: string, images: string[]) {
	return API.put<any, string[]>(
		`${ServerRoot.DATA}/series/${seriesId}/merge/images`,
		{ images },
		{
			single: {
				type: AxiosRequest.Single.PREV,
			},
		},
	);
}

// region 更新系列具体信息

/**
 * 更新系列标题。
 *
 * 传空字符串表示恢复默认标题（系列目录名），返回值为写入后的实际标题。
 */
export function updateSeriesTitle(seriesId: string, title: string) {
	return API.put<any, string>(
		`${ServerRoot.DATA}/series/${seriesId}/title`,
		{ title },
		{
			single: {
				type: AxiosRequest.Single.PREV,
			},
		},
	);
}

export function updateSeriesDescription(seriesId: string, description: string) {
	return API.put<any, null>(
		`${ServerRoot.DATA}/series/${seriesId}/description`,
		{ description },
		{
			single: {
				type: AxiosRequest.Single.PREV,
			},
		},
	);
}

export function updateSeriesDate(seriesId: string, year: number, month: number) {
	return API.put<any, null>(
		`${ServerRoot.DATA}/series/${seriesId}/date`,
		{ year, month },
		{
			single: {
				type: AxiosRequest.Single.PREV,
			},
		},
	);
}

export function removeSeriesDate(seriesId: string) {
	return API.delete<any, null>(`${ServerRoot.DATA}/series/${seriesId}/date`, {
		single: {
			type: AxiosRequest.Single.PREV,
		},
	});
}

export function updateSeriesStatus(seriesId: string, status: number) {
	return API.put<any, null>(
		`${ServerRoot.DATA}/series/${seriesId}/status`,
		{ status },
		{
			single: {
				type: AxiosRequest.Single.PREV,
			},
		},
	);
}

export function removeSeriesStatus(seriesId: string) {
	return API.delete<any, null>(`${ServerRoot.DATA}/series/${seriesId}/status`, {
		single: {
			type: AxiosRequest.Single.PREV,
		},
	});
}

export function updateSeriesTypes(type: 'add' | 'remove' | 'set', seriesId: string, types: number[]) {
	return API.put<any, null>(
		`${ServerRoot.DATA}/series/${seriesId}/types/${type}`,
		{ types },
		{
			single: {
				type: AxiosRequest.Single.PREV,
			},
		},
	);
}

export function updateSeriesImages(type: 'add' | 'remove' | 'set', seriesId: string, images: string[]) {
	return API.put<any, null>(
		`${ServerRoot.DATA}/series/${seriesId}/images/${type}`,
		{ images },
		{
			single: {
				type: AxiosRequest.Single.PREV,
			},
		},
	);
}

// endregion

/** 列出 `.img/` 里的图片文件与引用情况（图片选择器的「已有图片」） */
export function getSeriesImages(seriesId: string) {
	return API.get<any, SeriesImageFile[]>(`${ServerRoot.DATA}/series/${seriesId}/images`, {
		retry: {
			count: 2,
			delay: 500,
		},
	});
}

/**
 * 切换系列的主季。
 *
 * 主季是系列展示字段（标题/简介/日期/类型/状态）的来源季，服务端返回投影后的系列摘要，
 * 调用方直接用它覆盖本地值即可，不需要再拉一次详情。
 */
export function setSeriesMainSeason(seriesId: string, seasonId: string) {
	return API.put<any, SeriesSummary>(`${ServerRoot.DATA}/series/${seriesId}/main-season`, { seasonId });
}

/**
 * 覆盖系列详情页可见图片的顺序（系列图 + 各季图 + 合并成员图）。
 *
 * 入参与返回都是绝对路径；服务端同时回写系列与各季自己的子序。
 */
export function updateSeriesImageOrder(seriesId: string, images: string[]) {
	return API.put<any, string[]>(`${ServerRoot.DATA}/series/${seriesId}/images/order`, { images });
}
