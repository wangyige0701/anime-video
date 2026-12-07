/**
 * 抽屉「选条目」的时间范围：当前自然季度，或某一整年。
 *
 * 抽成纯函数有两个原因：季度边界（3/31 → 4/1）与年份上界（12/31 → 次年 1/1）都是
 * 差一天就出错的地方，单独测比在组件里点日期靠谱；另外「本季」「2024 年」这类文案
 * 要和区间一起变，散在模板里早晚会走偏。
 *
 * 区间一律**上界开区间**：服务端把它转成 `air_date: [">=from", "<to"]`，
 * 所以 `to` 写「下一季/下一年的第一天」，不会把相邻季度的首日算进来。
 */

export interface BangumiRange {
	/** 胶囊上的短标签 */
	label: string;
	/** 结果区说明，例如「2026 年 10 月新番」 */
	caption: string;
	airDate: { from: string; to: string };
	/** `season` = 当前自然季度，数字 = 某一年 */
	key: 'season' | number;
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
		key: year,
		label: `${year} 年`,
		caption: `${year} 年新番`,
		airDate: { from: `${year}-01-01`, to: `${year + 1}-01-01` },
	};
}

/**
 * 胶囊选项：本季 + 最近 `years` 年（含今年）。
 *
 * 不做「全部年份」下拉：找番几乎都是「最近两三年」或「某个明确的年份」，
 * 一条横向胶囊比一个滚到 1990 年的列表快得多。
 */
export function rangeChoices(now = new Date(), years = 5): BangumiRange[] {
	const current = now.getFullYear();
	const list = [quarterRange(now)];
	for (let index = 0; index < years; index++) {
		list.push(yearRange(current - index));
	}
	return list;
}
