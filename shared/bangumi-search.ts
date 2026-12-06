/**
 * Bangumi 搜索范围。
 *
 * 搜索接口按页返回，单次请求的 `limit` 由项目固定，用户能调的只有「查几页」。
 * 前端控件要用同一组边界，所以常量放 shared 而不是各写一份。
 *
 * `limit` 取 **10**：这是上游不传 `limit` 时的默认值，也正是加这个功能之前的实际候选规模
 * （旧代码只有一个 `.slice(0, 20)` 的客户端上限，请求本身从未带过 `limit`）。
 * 页数是在这 10 条之上再追加，所以「一页」必须等于历史行为，否则每次匹配的候选与
 * 提示词输入都会白涨一倍。
 */

/**
 * 单个关键词每页返回的条数（上游 `limit`，必须放在 query 上）。
 *
 * 实测上游对搜索接口的单次上限是 **20**（传 50 也只回 20 条），所以 10 既不是上限
 * 也不是保守取值，而是「默认页 = 原样」的锚点。调大前先算一下提示词体积：
 * 多 10 条候选大约多 700 字符，而那 10 条通常只是剧场版、总篇集这类长尾。
 */
export const BANGUMI_SEARCH_PAGE_SIZE = 10;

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
