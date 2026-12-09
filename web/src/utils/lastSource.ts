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
