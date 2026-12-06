import type { LibraryIdMap } from '~types/videos';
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
