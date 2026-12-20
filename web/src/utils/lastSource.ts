import { getStorageDatabase, STORAGE_TABLE, type StorageRow } from '@/storage';

interface SettingRow extends StorageRow {
	value: unknown;
}

/**
 * 「上次来源」记录：本机记住某个系列最近一次用的是哪个字幕组。
 *
 * 存 `settings` 表而不是新表：它只有几十条键值、只在管理端（PC）读，
 * 且 `settings` 表的淘汰策略是 `persistent`（不按容量丢）。键按**系列**存——
 * 同一部动画的不同季通常是同一个字幕组，按季存会让提示在换季时消失。
 *
 * 不写服务端：这是单台设备的操作习惯，跨设备同步没有意义（与收藏、历史的定位一致）。
 */
export interface LastSourceRecord {
	/**
	 * 站点「番剧-字幕组」id（番剧页锚点，如 `615`）。
	 *
	 * 注意它**不是**条目页的 `PublishGroup` id：后者是发布组，与站点字幕组列表不是
	 * 一套（实测站点「Kirara Fantasia」组下全是 `[黒ネズミたち]` 的条目）。
	 * 旧记录存的 `publishGroupId` 在读取时被忽略——对不上就不显示「上次」。
	 */
	subgroupId: string;
	/** 站点字幕组显示名；id 取不到时靠它匹配 */
	groupName: string;
	providerId: 'mikan';
	/** 记录时的镜像域名，切镜像后仍能判断这个组是在哪个站看到的 */
	baseUrl: string;
	updatedAt: number;
}

export function lastSourceKey(seriesId: string) {
	return `download.source.${seriesId}`;
}

/** 校正与写入「上次来源」用到的最小字段（与 `SourceItem` 结构兼容，utils 不反向依赖 api 层） */
export interface LastSourceItemLike {
	/** 标题首段前缀（发布者自己写的组名） */
	groupName?: string;
	/** 站点字幕组 id 与显示名；映射不到时缺省 */
	subgroupId?: string;
	subgroupName?: string;
}

/** 站点字幕组引用 */
export interface LastSourceGroupLike {
	id: string;
	name: string;
}

/**
 * 点击一条资源时要记住的字幕组。
 *
 * **有站点字幕组映射时只认 `subgroupId` / `subgroupName`**：没有映射说明这个前缀不属于
 * 任何站点组（或前缀冲突），把发布者前缀（`[黒ネズミたち]`）或发布组名当站点组名存下来，
 * 「上次来源」就会显示站点上根本找不到的组名——真实反馈过「上次来源：黒ネズミたち，
 * 实际是 Kirara Fantasia」。
 *
 * 番剧页取不到、整组降级为按标题前缀分组时（`siteMapped === false`），才退回前缀作为
 * 临时记忆；下次成功搜索会由 `reconcileLastSource()` 用条目的前缀 → 站点组关系纠正。
 * 返回 `null` 表示没有可确认的组，调用方不应覆盖已有记录。
 */
export function rememberableGroup(
	item: LastSourceItemLike,
	publishGroupName: string | undefined,
	siteMapped: boolean,
): { subgroupId: string; groupName: string } | null {
	const subgroupId = item.subgroupId?.trim() ?? '';
	const subgroupName = item.subgroupName?.trim() ?? '';
	if (subgroupId || subgroupName) {
		return { subgroupId, groupName: subgroupName };
	}
	if (siteMapped) {
		return null;
	}
	const fallback = item.groupName?.trim() || publishGroupName?.trim() || '';
	return fallback ? { subgroupId: '', groupName: fallback } : null;
}

/**
 * 用本次搜索结果校正已有记录，返回需要写回的字段；无需改动时返回 `null`。
 *
 * 两类历史脏记录都在这里自愈：
 * 1. 旧版本把发布者前缀（`黒ネズミたち`）写成了 `groupName`：新结果里同一条目的
 *    `groupName` 已是前缀、`subgroupName` 是站点组名（`Kirara Fantasia`），按前缀映射纠正；
 * 2. 站点后来改组名，或旧记录只有其中一个字段：按 `subgroupId` 对齐当前站点显示名、补齐 id。
 */
export function reconcileLastSource(
	record: LastSourceRecord | null,
	items: LastSourceItemLike[],
	groups: LastSourceGroupLike[] = [],
): { subgroupId: string; groupName: string } | null {
	if (!record) {
		return null;
	}
	const siteNames = new Map<string, string>();
	for (const group of groups) {
		if (group.id && group.name) {
			siteNames.set(group.id, group.name);
		}
	}
	for (const item of items) {
		if (item.subgroupId && item.subgroupName) {
			siteNames.set(item.subgroupId, item.subgroupName);
		}
	}
	const currentId = record.subgroupId.trim();
	const currentName = record.groupName.trim();

	// 按 id 对齐站点当前显示名（站点改组名后旧记录跟着更新）
	if (currentId && siteNames.has(currentId)) {
		const name = siteNames.get(currentId)!;
		return name === currentName ? null : { subgroupId: currentId, groupName: name };
	}
	// 名字已是站点组名：缺 id 时从条目补齐，方便下次按 id 命中
	if (currentName) {
		const sameName = items.find((item) => item.subgroupName?.trim() === currentName);
		const sameNameId = sameName?.subgroupId?.trim() ?? '';
		if (sameNameId) {
			return sameNameId !== currentId ? { subgroupId: sameNameId, groupName: currentName } : null;
		}
		// 站点列表里有同名字段但条目里暂时没有（例如全部条目都映射失败）：补 id
		for (const [id, name] of siteNames) {
			if (name === currentName) {
				return id !== currentId ? { subgroupId: id, groupName: currentName } : null;
			}
		}
		// 旧记录存的是发布者前缀：用同前缀条目的站点组映射纠正到站点名字
		const byPrefix = items.find((item) => item.groupName?.trim() === currentName && item.subgroupName?.trim());
		if (byPrefix) {
			return {
				subgroupId: byPrefix.subgroupId?.trim() ?? '',
				groupName: byPrefix.subgroupName!.trim(),
			};
		}
	}
	return null;
}

async function settingsTable() {
	return (await getStorageDatabase()).table<SettingRow>(STORAGE_TABLE.settings);
}

export async function readLastSource(seriesId: string): Promise<LastSourceRecord | null> {
	if (!seriesId) {
		return null;
	}
	const row = await (await settingsTable()).get(lastSourceKey(seriesId));
	return normalizeRecord(row?.value);
}

export async function writeLastSource(seriesId: string, record: Omit<LastSourceRecord, 'updatedAt'>) {
	if (!seriesId) {
		return;
	}
	const value: LastSourceRecord = { ...record, updatedAt: Date.now() };
	await (await settingsTable()).set({ key: lastSourceKey(seriesId), value });
}

/**
 * 老版本或手改的存储可能缺字段：逐字段兜底，不让详情页因为一条脏记录报错。
 * 只有「根本不是对象」才当作没有记录——那种情况连兜底都没意义。
 */
function normalizeRecord(value: unknown): LastSourceRecord | null {
	if (!value || typeof value !== 'object') {
		return null;
	}
	const record = value as Partial<LastSourceRecord>;
	return {
		subgroupId: typeof record.subgroupId === 'string' ? record.subgroupId : '',
		groupName: typeof record.groupName === 'string' ? record.groupName : '',
		providerId: 'mikan',
		baseUrl: typeof record.baseUrl === 'string' ? record.baseUrl : '',
		updatedAt: typeof record.updatedAt === 'number' ? record.updatedAt : 0,
	};
}
