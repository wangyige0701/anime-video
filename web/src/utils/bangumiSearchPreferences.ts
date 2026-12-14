import {
	BANGUMI_CUSTOM_KEYWORDS_MAX,
	BANGUMI_KEYWORD_MAX_LENGTH,
	BANGUMI_MEMBER_KEYWORDS_MAX,
	BANGUMI_SEARCH_PAGES_MAX,
	BANGUMI_SEARCH_PAGES_MIN,
	DEFAULT_BANGUMI_SEARCH_PAGES,
} from '~shared/bangumi-search';
import { HINT_MAX_LENGTH } from '~shared/bangumi-hint';

export interface BangumiSearchPreferences {
	searchPages: number;
	memberKeywords: string[];
	customKeywords: string[];
	matchHint: string;
}

/** 只按系列 ID 隔离偏好：同系列的系列页与季页复用检索习惯。 */
const keyOf = (seriesId: string) => `anime-video:bangumi-search:${seriesId}`;
const defaults = (): BangumiSearchPreferences => ({
	searchPages: DEFAULT_BANGUMI_SEARCH_PAGES,
	memberKeywords: [],
	customKeywords: [],
	matchHint: '',
});

function strings(value: unknown, maxCount: number, maxLength: number): string[] {
	if (!Array.isArray(value)) {
		return [];
	}
	return value
		.filter((item): item is string => typeof item === 'string' && item.length <= maxLength)
		.slice(0, maxCount);
}

export function readBangumiSearchPreferences(
	seriesId: string,
	storage?: Pick<Storage, 'getItem'>,
): BangumiSearchPreferences {
	try {
		// localStorage getter 本身也可能因浏览器权限抛错，必须放进 try 内。
		const raw = (storage ?? localStorage).getItem(keyOf(seriesId));
		if (!raw) {
			return defaults();
		}
		const value: Partial<BangumiSearchPreferences> = JSON.parse(raw);
		return {
			searchPages:
				Number.isInteger(value.searchPages) &&
				value.searchPages! >= BANGUMI_SEARCH_PAGES_MIN &&
				value.searchPages! <= BANGUMI_SEARCH_PAGES_MAX
					? value.searchPages!
					: DEFAULT_BANGUMI_SEARCH_PAGES,
			// 条数与长度都取与服务端 schema 同一份值：截断口径不一致时会出现「存得下、请求被拒」
			memberKeywords: strings(value.memberKeywords, BANGUMI_MEMBER_KEYWORDS_MAX, HINT_MAX_LENGTH),
			customKeywords: strings(value.customKeywords, BANGUMI_CUSTOM_KEYWORDS_MAX, BANGUMI_KEYWORD_MAX_LENGTH),
			matchHint: typeof value.matchHint === 'string' ? value.matchHint.slice(0, HINT_MAX_LENGTH) : '',
		};
	} catch {
		return defaults();
	}
}

export function saveBangumiSearchPreferences(
	seriesId: string,
	value: BangumiSearchPreferences,
	storage?: Pick<Storage, 'setItem'>,
) {
	try {
		(storage ?? localStorage).setItem(keyOf(seriesId), JSON.stringify(value));
	} catch {
		// 私密浏览或容量限制不影响同步流程。
	}
}
