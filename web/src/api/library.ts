import type { LibraryIdMap } from '~types/videos';
import type { TrashDeleteResult, TrashView } from '@/@types/library-trash';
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

/**
 * 回收目录总览（只读）。
 *
 * 换源下来的旧片源都在各库根的 `.trash/episodes`，服务端只返回文件名/大小/时间，
 * 不含系列或集的身份——文件被移走后就与集无关了，给它们挂上旧 id 反而会误导。
 */
export function getLibraryTrash() {
	return API.get<any, TrashView>(`${ServerRoot.DATA}/library/trash`);
}

/**
 * 删除回收目录里的文件。
 *
 * 参数走查询串而不是请求体：`DELETE` 的 body 默认不被服务端解析（`koa-body` 只处理
 * POST / PUT / PATCH），走 query 就不必为一个接口改全局解析器。文件名可能含空格、
 * 中文与 `#`/`&`，统一交给 `URLSearchParams` 编码；批量时调用方要分批（URL 有长度上限）。
 *
 * `names` 缺省表示清空该根（目录保留）。服务端只删 `.trash/episodes` 第一层的普通文件，
 * 文件名必须是纯 basename；删除不可恢复，调用方必须先做二次确认。
 */
export function deleteLibraryTrash(root: string, names?: string[]) {
	// 空数组 = 一个都不删，必须在这里直接返回：`URLSearchParams` 不会把空数组编码成参数，
	// 请求看起来就是「缺省」，服务端会按「清空该根」执行。勾选集合被筛空的调用方
	// 一旦走到这里，就是一次不可恢复的整根清空。
	if (names && !names.length) {
		return Promise.resolve<TrashDeleteResult>({ deleted: 0, freed: 0 });
	}
	const params = new URLSearchParams({ root });
	for (const name of names ?? []) {
		params.append('names', name);
	}
	return API.delete<any, TrashDeleteResult>(`${ServerRoot.DATA}/library/trash?${params.toString()}`);
}
