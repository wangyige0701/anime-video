/**
 * 主季指针的**跨系列**失效通知。
 *
 * 主季指针可以指向合并成员系列的季（见 `server/data/main-season.ts`）。那种情况下，
 * 「写季」与「读投影」不在同一个系列对象上：`Season.write()` 只能通知它自己的父系列，
 * 而持有这条指针的**主系列**内存里还留着一份旧的投影缓存，页面会一直显示同步前的值。
 *
 * 反向查找不能靠遍历：`Season` 里只有 `this.series`（父系列），没有「谁把我当主季」。
 * 于是这里放一张 `季 id → 持有者` 的登记表：
 * - `Series.setMainSeason()` 写完指针后登记，换指针或清空时撤销；
 * - 读投影时若发现指针落在合并成员上，也补一次登记（进程重启后指针已经存在，没人写过它）；
 * - `Season.write() / mutate()` 写完通知登记表里的持有者。
 *
 * 放在独立模块而不是 `Series` 静态成员：`season.ts` 只 `import type { Series }`，
 * 反向依赖 `Series` 会形成运行时循环。
 */
export interface MainSeasonProfileHolder {
	invalidateProfile(): void;
}

const holders = new Map<string, Set<MainSeasonProfileHolder>>();

/** 登记「这个系列的主季是这一季」 */
export function holdMainSeason(seasonId: string, holder: MainSeasonProfileHolder) {
	if (!seasonId) {
		return;
	}
	const group = holders.get(seasonId);
	if (group) {
		group.add(holder);
		return;
	}
	holders.set(seasonId, new Set([holder]));
}

/** 撤销登记（换指针、清空指针、系列实例被回收时） */
export function releaseMainSeason(seasonId: string, holder: MainSeasonProfileHolder) {
	const group = holders.get(seasonId);
	if (!group) {
		return;
	}
	group.delete(holder);
	if (!group.size) {
		holders.delete(seasonId);
	}
}

/** 撤销某个持有者的全部登记：不知道它登记过哪些季，只能扫一遍（系列数量级很小） */
export function releaseAllMainSeasons(holder: MainSeasonProfileHolder) {
	for (const [seasonId, group] of holders) {
		group.delete(holder);
		if (!group.size) {
			holders.delete(seasonId);
		}
	}
}

/** 某一季被写过：通知所有把它当主季的系列重新派生投影字段 */
export function notifyMainSeasonHolders(seasonId: string) {
	const group = holders.get(seasonId);
	if (!group) {
		return;
	}
	for (const holder of group) {
		holder.invalidateProfile();
	}
}
