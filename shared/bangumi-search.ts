/**
 * Bangumi 搜索范围。
 *
 * 搜索接口按页返回，单次请求的 `limit` 由项目固定，用户能调的只有「查几页」。
 * 前端控件要用同一组边界，所以常量放 shared 而不是各写一份。
 *
 * `limit` 取 **10**：这个值必须由本项目传给上游，不能依赖上游默认——`offset` 是
 * 「页号 × 页大小」算出来的，页大小一旦不受自己管控，翻页步长就跟着上游漂移。
 * 10 同时等于加这个功能之前的实际候选规模（旧代码只有一个 `.slice(0, 20)` 的客户端
 * 上限，请求本身从未带过 `limit`），所以「一页」也就是历史行为。
 */

/**
 * 单个关键词每页的条数（请求里的 `limit`，必须放在 query 上）。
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
 * 用户自定义关键词的条数上限。
 *
 * 每个关键词都要单独检索一轮（页数 × 请求），正片与剧场版名字差异很大时需要两三个，
 * 8 个足够覆盖「正片 + 剧场版 + 别名」的组合，再多只是把同义反复喂给上游。
 */
export const BANGUMI_CUSTOM_KEYWORDS_MAX = 8;

/** 单条关键词的长度上限：上游按标题搜索，超长串只会是误粘贴 */
export const BANGUMI_KEYWORD_MAX_LENGTH = 40;

/**
 * 成员关键词（勾选的季标题）条数上限。
 *
 * 只服务「系列级匹配」：合并组有几十个季时，把每个季标题都勾上等于把上游翻成几十轮。
 * 服务端 schema 用它拒绝超限请求，前端存检索偏好时用同一份截断——两处各写一个数字，
 * 改上限就会变成「界面还能勾、请求被拒」。
 */
export const BANGUMI_MEMBER_KEYWORDS_MAX = 50;

/**
 * 归一化用户自定义关键词。
 *
 * 去掉首尾空白与空串、按条数截断、超长条丢弃；重复项在 `buildKeywords()` 里统一去重。
 * schema 已经把关，这里服务「直接调用编排层」的场景，非法值退回空数组而不是抛错。
 */
export function normalizeCustomKeywords(value: unknown): string[] {
	if (!Array.isArray(value)) {
		return [];
	}
	const keywords: string[] = [];
	for (const item of value) {
		if (typeof item !== 'string') {
			continue;
		}
		const keyword = item.trim();
		if (!keyword || keyword.length > BANGUMI_KEYWORD_MAX_LENGTH) {
			continue;
		}
		keywords.push(keyword);
		if (keywords.length >= BANGUMI_CUSTOM_KEYWORDS_MAX) {
			break;
		}
	}
	return keywords;
}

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

/**
 * 检索偏移的上限（条数）。
 *
 * 「加载更多」按 offset 接着翻页，理论上限由上游给；这里兜一个 50 页，
 * 既是防止脚本拿 offset 无限打上游，也够覆盖任何一次人工挑选。
 */
export const BANGUMI_SEARCH_OFFSET_MAX = BANGUMI_SEARCH_PAGE_SIZE * 50;

/**
 * 归一化偏移。
 *
 * 与页数同样的理由：schema 已经把关，这里只服务「直接调用编排层」的场景，
 * 非法值回退 0 而不是抛错。
 */
export function normalizeBangumiSearchOffset(value: unknown) {
	if (typeof value !== 'number' || !Number.isFinite(value)) {
		return 0;
	}
	const offset = Math.floor(value);
	if (offset < 0) {
		return 0;
	}
	return Math.min(offset, BANGUMI_SEARCH_OFFSET_MAX);
}
