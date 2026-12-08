/**
 * 抽屉「选条目」的时间范围：当前自然季度、某一整年，或某年的某个季度。
 *
 * 抽成纯函数有两个原因：季度边界（3/31 → 4/1、12/31 → 次年 1/1）与年份上界都是
 * 差一天就出错的地方，单独测比在组件里点日期靠谱；另外「本季」「2024 年 4 月」这类文案
 * 要和区间一起变，散在模板里早晚会走偏。
 *
 * 区间一律**上界开区间**：服务端把它转成 `air_date: [">=from", "<to"]`，
 * 所以 `to` 写「下一季/下一年的第一天」，不会把相邻区间首日算进来。
 */

/**
 * 范围 key。
 *
 * 字符串而不是联合对象：胶囊、当前选中、面板状态都拿它做 `===` 比较，
 * 三种取值自带语义且互不相等——`season` / `2024`（整年）/ `2024-Q2`（某年第 2 季度）。
 * 季度固定写 `Q1..Q4`，`2024-Q2` 与 `2024-2` 不会变成两个不同的 key。
 */
export type BangumiRangeKey = 'season' | `${number}` | `${number}-Q${1 | 2 | 3 | 4}`;

export interface BangumiRange {
	/** 胶囊上的短标签 */
	label: string;
	/** 结果区说明，例如「2026 年 10 月新番」 */
	caption: string;
	airDate: { from: string; to: string };
	key: BangumiRangeKey;
}

/** 本地日期 → `YYYY-MM-DD`。用本地时区：用户看到的「10 月新番」是他所在时区的 10 月 */
export function toDateString(date: Date) {
	const month = `${date.getMonth() + 1}`.padStart(2, '0');
	const day = `${date.getDate()}`.padStart(2, '0');
	return `${date.getFullYear()}-${month}-${day}`;
}

/** 当前自然季度（1–3 / 4–6 / 7–9 / 10–12） */
export function quarterRange(now = new Date()): BangumiRange {
	const startMonth = Math.floor(now.getMonth() / 3) * 3;
	const year = now.getFullYear();
	return {
		key: 'season',
		label: '本季',
		caption: `${year} 年 ${startMonth + 1} 月新番`,
		airDate: {
			from: toDateString(new Date(year, startMonth, 1)),
			to: toDateString(new Date(year, startMonth + 3, 1)),
		},
	};
}

/** 整年：1 月 1 日 ~ 次年 1 月 1 日 */
export function yearRange(year: number): BangumiRange {
	return {
		key: `${year}`,
		label: `${year} 年`,
		caption: `${year} 年新番`,
		airDate: { from: `${year}-01-01`, to: `${year + 1}-01-01` },
	};
}

/**
 * 某年的某个季度（`quarter` 1–4）：季度首月 1 日 ~ 下季度首月 1 日。
 *
 * 标签用季度的起始月（「2024 年 4 月」）而不是「第 2 季度」：番剧语境里
 * 「4 月新番」就是这一季的全部作品，区间与叫法都对得上。
 *
 * 10–12 月这一季的上界要进位到次年 1 月，`new Date(year, 9 + 3, 1)` 直接处理了跨年——
 * 手写 `month + 3` 会在第四季度得到 `2024-13-01`，上游要么报错要么静默查空。
 */
export function quarterOfYearRange(year: number, quarter: number): BangumiRange {
	const startMonth = (quarter - 1) * 3;
	const label = `${year} 年 ${startMonth + 1} 月`;
	return {
		key: quarterKeyOf(year, quarter),
		label,
		caption: `${label}新番`,
		airDate: {
			from: toDateString(new Date(year, startMonth, 1)),
			to: toDateString(new Date(year, startMonth + 3, 1)),
		},
	};
}

/**
 * 胶囊选项：本季 + 最近 `years` 年（含今年）。
 *
 * 只把「最近两三年」摆成一排：找番绝大多数落在这一段，横向胶囊比一个滚到 1990 年的
 * 列表快得多。其它年份与具体季度走「精确时间」面板。
 */
export function rangeChoices(now = new Date(), years = 5): BangumiRange[] {
	const current = now.getFullYear();
	const list = [quarterRange(now)];
	for (let index = 0; index < years; index++) {
		list.push(yearRange(current - index));
	}
	return list;
}

/**
 * 年份选择器的下限：Bangumi 的番剧记录基本从 1960 年代开始。
 *
 * 再往前不是没有数据，而是「1960 年以前的番」几乎不会有人按年份找；
 * 给个下界是为了让选择器有终点，而不是把列表变成无底洞。
 */
export const EARLIEST_RANGE_YEAR = 1960;

/** 年份选择器的全部年份：今年 → 1960，由近到远 */
export function yearChoices(now = new Date(), earliest = EARLIEST_RANGE_YEAR): number[] {
	const current = now.getFullYear();
	const list: number[] = [];
	for (let year = current; year >= earliest; year--) {
		list.push(year);
	}
	return list;
}

/** 年份 → 整年的 key */
export function yearKeyOf(year: number): BangumiRangeKey {
	return `${year}` as BangumiRangeKey;
}

/** 年/季度 → key，与 `quarterOfYearRange()` 的 key 对齐 */
export function quarterKeyOf(year: number, quarter: number): BangumiRangeKey {
	return `${year}-Q${quarter}` as BangumiRangeKey;
}

/**
 * 按 key 还原区间。
 *
 * 任意年份与季度（不在胶囊里）也要能算区间，因此不能只从 `rangeChoices()` 里查表。
 * `now` 由调用方给，避免渲染期间跨季度/跨年时同一个 key 前后算出不同区间。
 *
 * 解析不出来（脏状态、手改成 `2024-Q5`）一律回落本季：「查不到就查当季」比
 * 抛错或查一个不存在的区间更容易被用户理解。
 */
export function rangeChoice(key: BangumiRangeKey, now = new Date()): BangumiRange {
	if (key === 'season') {
		return quarterRange(now);
	}
	const quarterMatch = /^(\d{4})-Q([1-4])$/.exec(key);
	if (quarterMatch) {
		return quarterOfYearRange(Number(quarterMatch[1]), Number(quarterMatch[2]));
	}
	const yearMatch = /^(\d{4})$/.exec(key);
	if (yearMatch) {
		return yearRange(Number(yearMatch[1]));
	}
	return quarterRange(now);
}
