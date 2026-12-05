/**
 * Bangumi 搜索范围。
 *
 * 搜索接口按页返回，单次请求的 `limit` 由项目固定，用户能调的只有「查几页」。
 * 前端控件要用同一组边界，所以常量放 shared 而不是各写一份。
 *
 * `limit` 固定 20 而不是取上游上限 50：一页 20 条正好对应「每关键词最多 20 个候选」
 * 的历史行为，页数 × 20 也容易向用户解释候选规模。
 */

/** 单个关键词每页返回的条数（上游 `limit`，必须放在 query 上） */
export const BANGUMI_SEARCH_PAGE_SIZE = 20;

/** 一次匹配最多翻几页：再多也只是把长尾的同名作品塞给模型，token 涨得比准确率快 */
export const BANGUMI_SEARCH_PAGES_MAX = 5;

export const BANGUMI_SEARCH_PAGES_MIN = 1;

/** 默认只查一页：多数系列首页就能命中，翻更多页是可选项 */
export const DEFAULT_BANGUMI_SEARCH_PAGES = 1;

/**
 * 归一化页数。
 *
 * 接口入参由 zod 把关，这里只服务「直接调用编排层」的场景（测试、脚本、将来别的入口），
 * 非法值回退默认值而不是抛错，避免一处缺省把整次匹配拦下来。
 */
export function normalizeBangumiSearchPages(value: unknown) {
	if (typeof value !== 'number' || !Number.isFinite(value)) {
		return DEFAULT_BANGUMI_SEARCH_PAGES;
	}
	const pages = Math.floor(value);
	if (pages < BANGUMI_SEARCH_PAGES_MIN) {
		return BANGUMI_SEARCH_PAGES_MIN;
	}
	if (pages > BANGUMI_SEARCH_PAGES_MAX) {
		return BANGUMI_SEARCH_PAGES_MAX;
	}
	return pages;
}
