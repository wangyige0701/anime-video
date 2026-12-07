/**
 * 独立检索接口（新建抽屉用）的响应结构。
 *
 * 与服务端 `server/src/integrations/bangumi/discover.ts` 的 `BangumiCandidateView` /
 * `BangumiSubjectDetail` 一一对应；这里只声明链路要用的字段，不复制服务端规则。
 */

/** 候选条目：结果网格与确认页的输入 */
export interface BangumiDiscoverCandidate {
	id: number;
	name: string;
	nameCn: string;
	/** 首播日期 `YYYY-MM-DD`，未定档时缺省 */
	date?: string;
	platform?: string;
	/** 本篇话数 */
	eps?: number;
	summary?: string;
	/** `grid` 缩略图，没有封面时为空串 */
	cover: string;
	tags: string[];
	rating: number | null;
	collection: number | null;
	/** 放送星期：1=周一 … 7=周日，未定档时缺失 */
	airWeekday?: number;
}

/** 条目详情：确认页展示简介、封面各尺寸 */
export interface BangumiDiscoverSubject {
	id: number;
	name: string;
	nameCn: string;
	date?: string;
	platform?: string;
	eps?: number;
	summary?: string;
	images: Partial<Record<'large' | 'common' | 'medium' | 'small' | 'grid', string>>;
	tags: string[];
	/** 放送星期：1=周一 … 7=周日，未定档时缺失 */
	airWeekday?: number;
}

/** 检索入参：关键词与季度至少给一个（服务端 schema 的 refine 约束） */
export interface BangumiDiscoverSearchInput {
	keyword?: string;
	airDate?: { from: string; to: string };
	sort?: 'match' | 'heat' | 'rank' | 'score';
	/** 一次最多 5 页，缺省 1 */
	searchPages?: number;
}
