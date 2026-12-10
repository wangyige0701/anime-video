import type { LibraryIdMap } from '~types/videos';
import { makeEntityId } from '~server/data/library/ids';

/**
 * 整库副本的前缀修复（纯数据变换，不碰磁盘）。
 *
 * 复制整库会得到两份同前缀的库，`LibraryRoot.loadAll` 判定前缀冲突后两个库都不索引。
 * 修复只能靠「换前缀 + 按新前缀重算全部 id」，而 id 是所有引用的外键，因此必须同时处理：
 *
 * - `series/seasons/episodes[].id` 重算；
 * - `mergedIds` / `mergedSeasonOrder` 指向本库的项换成新 id，**指向库外的项丢弃**
 *   （副本与原库的合并关系本来就该断开，留着只会在下次扫描被当成悬空值清掉）；
 * - `hostSeasonId` 与 `mainSeasonId` 同理：两者都是「指向某一季」的外键，
 *   `hostSeasonId` 只引用同系列的季，`mainSeasonId` 可以指向合并成员的季。
 *   换前缀后不重算就会留下一个永远解析不出来的指针——读取层只会静默回落，
 *   用户看到的是「副本里主季选择丢了」，而库文件里还留着旧 id；
 * - `mergedImageOrder` 的**键前缀**换成新前缀（键里含 idPrefix，不换等于全部解析失败，
 *   图片顺序静默清空）；其它库前缀的键一并丢弃——跨库 `mergedIds` 已经断开，
 *   这些成员图不会再进入池子。
 *
 * 产出 `.data/idmap.json` 的内容：浏览器里的历史/收藏按旧 id 找不回来时靠它重映射。
 *
 * 类型上它接收已解析的库文件对象（`{ version, idPrefix, series }`），不依赖 `Data`：
 * 这条路径只在本机 CLI 里跑一次，不该经过防抖与进程内缓存。
 */
export interface ResetPrefixResult {
	file: Record<string, unknown>;
	idmap: LibraryIdMap & { prefix: string };
	dropped: number;
	series: number;
	seasons: number;
	episodes: number;
}

type Store = Record<string, unknown>;

interface SeasonOwner {
	seriesName: string;
	seasonName: string;
}

export function resetPrefixContent(raw: unknown, newPrefix: string): ResetPrefixResult {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
		throw new Error('库文件内容不是对象，无法重置前缀');
	}
	const file = raw as Store;
	const series = Array.isArray(file.series) ? (file.series as Store[]) : [];
	// 深拷一份：调用方可能还持有原对象（dry-run 时不能顺手改掉内存里的库）
	const next = JSON.parse(JSON.stringify(file)) as Store;
	const nextSeries = next.series as Store[];

	const idmap: LibraryIdMap & { prefix: string } = {
		generatedAt: new Date().toISOString(),
		prefix: newPrefix,
		series: {},
		seasons: {},
		episodes: {},
	};
	let seasons = 0;
	let episodes = 0;
	let dropped = 0;

	// 引用改写需要「旧 id → 名称」的索引：先建全库索引，再逐项改写
	const seriesNames = new Map<string, string>();
	const seasonOwners = new Map<string, SeasonOwner>();
	for (const item of series) {
		const name = requireName(item, '系列');
		const id = typeof item.id === 'string' ? item.id : '';
		if (id) {
			seriesNames.set(id, name);
		}
		for (const season of (item.seasons as Store[] | undefined) ?? []) {
			const id2 = typeof season.id === 'string' ? season.id : '';
			if (id2) {
				seasonOwners.set(id2, { seriesName: name, seasonName: requireName(season, '季') });
			}
		}
	}

	for (const item of nextSeries) {
		const name = requireName(item, '系列');
		const oldSeriesId = typeof item.id === 'string' ? item.id : '';
		if (oldSeriesId) {
			idmap.series[oldSeriesId] = makeEntityId(newPrefix, [name]);
		}
		item.id = makeEntityId(newPrefix, [name]);

		for (const season of (item.seasons as Store[] | undefined) ?? []) {
			const seasonName = requireName(season, '季');
			const oldSeasonId = typeof season.id === 'string' ? season.id : '';
			if (oldSeasonId) {
				idmap.seasons[oldSeasonId] = makeEntityId(newPrefix, [name, seasonName]);
			}
			season.id = makeEntityId(newPrefix, [name, seasonName]);
			seasons += 1;

			const host = typeof season.hostSeasonId === 'string' ? season.hostSeasonId : '';
			if (host) {
				const owner = seasonOwners.get(host);
				// 指向库外（或悬空）时清空：回到「并入系列」，不要留下解析不出来的 id
				if (owner) {
					season.hostSeasonId = makeEntityId(newPrefix, [owner.seriesName, owner.seasonName]);
				} else {
					season.hostSeasonId = '';
					dropped += 1;
				}
			}

			for (const episode of (season.episodes as Store[] | undefined) ?? []) {
				const fileName = requireName(episode, '集');
				const oldEpisodeId = typeof episode.id === 'string' ? episode.id : '';
				if (oldEpisodeId) {
					idmap.episodes[oldEpisodeId] = makeEntityId(newPrefix, [name, seasonName, fileName]);
				}
				episode.id = makeEntityId(newPrefix, [name, seasonName, fileName]);
				episodes += 1;
			}
		}

		// 主季指针：与 `hostSeasonId` 同一条规则（按「旧 id → 季名」索引重算，
		// 指不到本库的季就清空，让系列回落到自身字段）。漏掉这一段不会报错，
		// 只会让副本里的主季指针悬空——读取层静默回落，等于悄悄丢掉这次选择。
		const mainSeasonId = typeof item.mainSeasonId === 'string' ? item.mainSeasonId : '';
		if (mainSeasonId) {
			const owner = seasonOwners.get(mainSeasonId);
			if (owner) {
				item.mainSeasonId = makeEntityId(newPrefix, [owner.seriesName, owner.seasonName]);
			} else {
				item.mainSeasonId = '';
				dropped += 1;
			}
		}

		const mergedIds = remapSeriesIds(item.mergedIds, seriesNames, newPrefix);
		item.mergedIds = mergedIds.list;
		dropped += mergedIds.dropped;

		const mergedSeasons = remapList(item.mergedSeasonOrder, (id) => {
			const owner = seasonOwners.get(id);
			return owner ? makeEntityId(newPrefix, [owner.seriesName, owner.seasonName]) : void 0;
		});
		item.mergedSeasonOrder = mergedSeasons.list;
		dropped += mergedSeasons.dropped;

		const oldPrefix = typeof file.idPrefix === 'string' ? file.idPrefix : '';
		const nextOrder: string[] = [];
		for (const key of Array.isArray(item.mergedImageOrder) ? item.mergedImageOrder : []) {
			if (typeof key !== 'string' || !key) {
				dropped += 1;
				continue;
			}
			if (key.startsWith(`${newPrefix}/`)) {
				nextOrder.push(key);
				continue;
			}
			if (oldPrefix && key.startsWith(`${oldPrefix}/`)) {
				nextOrder.push(`${newPrefix}/${key.slice(oldPrefix.length + 1)}`);
				continue;
			}
			// 其它库前缀的键：跨库合并的 mergedIds 已经断开，这些成员图不会再出现在池子里，
			// 留着只是指向不属于本库的图片；计入丢弃，与 mergedIds 的处理保持一致。
			dropped += 1;
		}
		item.mergedImageOrder = nextOrder;
	}

	next.idPrefix = newPrefix;
	return { file: next, idmap, dropped, series: nextSeries.length, seasons, episodes };
}

function requireName(record: Store, label: string) {
	const name = typeof record.name === 'string' ? record.name : typeof record.path === 'string' ? record.path : '';
	if (!name) {
		throw new Error(`${label}记录缺少 name/path，无法重算 id`);
	}
	return name;
}

function remapList(value: unknown, map: (id: string) => string | undefined) {
	const list: string[] = [];
	let dropped = 0;
	for (const item of Array.isArray(value) ? value : []) {
		if (typeof item !== 'string') {
			dropped += 1;
			continue;
		}
		const mapped = map(item);
		if (mapped) {
			list.push(mapped);
		} else {
			dropped += 1;
		}
	}
	return { list, dropped };
}

function remapSeriesIds(value: unknown, names: Map<string, string>, prefix: string) {
	const list: string[] = [];
	let dropped = 0;
	for (const item of Array.isArray(value) ? value : []) {
		const name = typeof item === 'string' ? names.get(item) : void 0;
		if (name) {
			list.push(makeEntityId(prefix, [name]));
		} else {
			dropped += 1;
		}
	}
	return { list, dropped };
}
