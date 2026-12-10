import type { LibraryIdMap } from '~types/videos';
import type {
	CreateEntryResult,
	LibraryRootEntries,
	LibraryRootOption,
	SeasonCreateRequest,
	SeriesCreateInput,
} from '@/@types/library-create';
import { AxiosRequest } from 'axios-useful';
import { ServerRoot } from '~shared/server-route-config';
import { API } from '@/api';

/**
 * 获取库迁移产出的 id 映射。
 *
 * 只读、只含哈希；尚未迁移时服务端返回 404，调用方按"没有映射"处理。
 */
export function getIdMap() {
	return API.get<any, LibraryIdMap>(`${ServerRoot.DATA}/library/id-map`);
}

/**
 * 允许根目录列表（只读）。
 *
 * 新建抽屉要先用 `rootIndex` 选根，而目录白名单本身只由 CLI / 设置页维护；
 * 这里只读、不返回库文件内容。
 */
export function getLibraryRoots() {
	return API.get<any, LibraryRootOption[]>(`${ServerRoot.DATA}/library/roots`);
}

/**
 * 根目录下已有的系列与目录名（只读）。
 *
 * 新建抽屉用它做两件事：系列目录名可以直接选一个已有系列（往它里面加一季），
 * 以及提交前判重。不重扫库，结果可能稍旧——服务端创建时仍会 409，文案会指向正确做法。
 */
export function getLibraryEntries(rootIndex: number) {
	return API.get<any, LibraryRootEntries>(`${ServerRoot.DATA}/library/entries`, { params: { rootIndex } });
}

/**
 * 新建系列（连带首季）。
 *
 * `PREV` 单请求策略：建目录不可重复，连点两下会得到两个目录与两条库记录。
 * 服务端另有 10 分钟 10 次的限流，超限返回 429。
 */
export function createLibrarySeries(input: SeriesCreateInput) {
	return API.post<any, CreateEntryResult>(`${ServerRoot.DATA}/library/series`, input, {
		single: {
			type: AxiosRequest.Single.PREV,
		},
	});
}

/** 新建季：目录固定在 `seriesId` 所属系列下 */
export function createLibrarySeason(input: SeasonCreateRequest) {
	return API.post<any, CreateEntryResult>(`${ServerRoot.DATA}/library/season`, input, {
		single: {
			type: AxiosRequest.Single.PREV,
		},
	});
}
