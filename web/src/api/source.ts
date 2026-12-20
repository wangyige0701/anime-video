import { AxiosRequest } from 'axios-useful';
import { ServerRoot } from '~shared/server-route-config';
import { API } from '@/api';

/**
 * 下载源（蜜柑）接口。
 *
 * 搜索只给条目列表（不含磁力）；磁力在用户点击「复制 / 迅雷」时才解析，
 * 服务端按 hash 缓存 10 分钟。契约见 `docs/modules/server/download-source.md`。
 */
export interface SourceItem {
	/** 条目页 URL 末段的 40 位 infohash */
	hash: string;
	title: string;
	pageUrl: string;
	/** 字节数；合集条目给的是总大小，UI 标注「约」 */
	sizeBytes?: number;
	/** ISO 时间串 */
	publishedAt?: string;
	/** 从标题解析出的集号，不保证等于官方集号 */
	episodeNumber?: number;
	/** 标题首段的字幕组名（发布者自己写的 `[组名]`），列表阶段的近似值 */
	groupName?: string;
	/**
	 * 站点「番剧-字幕组」id 与显示名（由服务端按组 RSS 的结构化归属标注）。
	 *
	 * 与 `groupName` 的区别：发布者写在标题里的前缀可能已经改名（实测站点的
	 * 「Kirara Fantasia」组下全是 `[黒ネズミたち]` 的条目），分组与「上次来源」
	 * 以这两个字段为准，取不到时才回退 `groupName`。
	 */
	subgroupId?: string;
	subgroupName?: string;
}

/** 站点字幕组（顺序与番剧页一致，用于 tab 排序） */
export interface SourceGroupRef {
	id: string;
	name: string;
}

export interface SourceSearchResult {
	provider: 'mikan';
	baseUrl: string;
	host: string;
	keyword: string;
	items: SourceItem[];
	/** 站点只给最近 100 条，UI 据此提示 */
	limited: boolean;
	/** 用于补全「同一番剧其它字幕组」的番剧 id；服务端没取到时缺省 */
	bangumiId?: number;
	/** 站点的字幕组列表；取不到时缺省（此时按标题前缀分组） */
	groups?: SourceGroupRef[];
	/** 结果覆盖范围：`keyword` 关键词命中，`bangumi` 该番剧全部条目（含其它字幕组） */
	scopes: Array<'keyword' | 'bangumi'>;
}

export interface SourcePublishGroup {
	/** 新版条目页不提供字幕组链接，此时只有名字 */
	id?: number;
	name: string;
}

export interface SourceResolved {
	hash: string;
	/** `page` 含 tracker；`hash` 表示只拿到仅 xt 的磁力 */
	source: 'page' | 'hash';
	magnet: string;
	publishGroup?: SourcePublishGroup;
}

const SOURCE_URL = `${ServerRoot.DATA}/sources`;

/** 关键词留空时服务端用季标题兜底 */
export function searchSeasonSource(seasonId: string, keyword?: string) {
	return API.post<any, SourceSearchResult>(
		`${ServerRoot.DATA}/season/${encodeURIComponent(seasonId)}/source/search`,
		keyword ? { keyword } : {},
		{
			// 搜索是可重复的只读请求：连点两次不该排队等前一次
			single: { type: AxiosRequest.Single.NEXT },
			// 错误由抽屉内联显示，不要再弹全局浮层
			silentError: true,
		},
	);
}

export function resolveSource(hash: string) {
	return API.post<any, SourceResolved>(`${SOURCE_URL}/resolve`, { providerId: 'mikan', hash }, { silentError: true });
}
