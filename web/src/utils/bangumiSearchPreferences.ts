import {
	BANGUMI_CUSTOM_KEYWORDS_MAX,
	BANGUMI_KEYWORD_MAX_LENGTH,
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
			memberKeywords: strings(value.memberKeywords, 50, HINT_MAX_LENGTH),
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
