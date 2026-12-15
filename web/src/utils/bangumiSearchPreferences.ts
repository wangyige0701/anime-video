import {
	BANGUMI_CUSTOM_KEYWORDS_MAX,
	BANGUMI_KEYWORD_MAX_LENGTH,
	BANGUMI_MEMBER_KEYWORDS_MAX,
	BANGUMI_SEARCH_PAGES_MAX,
	BANGUMI_SEARCH_PAGES_MIN,
	DEFAULT_BANGUMI_SEARCH_PAGES,
} from '~shared/bangumi-search';
import { HINT_MAX_LENGTH } from '~shared/bangumi-hint';
import { getStorageDatabase, STORAGE_TABLE } from '@/storage';
import type { StorageRow } from '@/storage/types';

/**
 * 检索偏好的归属。
 *
 * 系列页与季页**各存一行**：同一个系列下的季有自己的一套检索条件，在季页改页数
 * 不该顺手把系列页的习惯改掉。`id` 用各自的 id（系列 id / 季 id），
 * 不再靠「季归属系列」去共享。
 */
export interface BangumiSearchScope {
	kind: 'series' | 'season';
	id: string;
}

export interface BangumiSearchPreferences {
	searchPages: number;
	/** 只对系列级有意义：季级检索接口没有这个参数，读取与写入都固定为空 */
	memberKeywords: string[];
	customKeywords: string[];
	/** 匹配步骤（第 1 步）的补充说明 */
	matchHint: string;
	/** 对齐步骤（第 3 步）的补充说明 */
	alignHint: string;
}

interface BangumiSearchRow extends StorageRow {
	kind: 'series' | 'season';
	scopeId: string;
	searchPages: number;
	memberKeywords: string[];
	customKeywords: string[];
	matchHint: string;
	alignHint: string;
}

const defaults = (): BangumiSearchPreferences => ({
	searchPages: DEFAULT_BANGUMI_SEARCH_PAGES,
	memberKeywords: [],
	customKeywords: [],
	matchHint: '',
	alignHint: '',
});

/** 主键带 `kind`：系列 id 与季 id 都是目录哈希，不能靠「长得不像」来区分 */
const keyOf = (scope: BangumiSearchScope) => `${scope.kind}:${scope.id}`;

function strings(value: unknown, maxCount: number, maxLength: number): string[] {
	if (!Array.isArray(value)) {
		return [];
	}
	return value
		.filter((item): item is string => typeof item === 'string' && item.length <= maxLength)
		.slice(0, maxCount);
}

/**
 * 行 → 偏好。
 *
 * 逐项校验而不是直接信任落盘内容：存储可能被旧版本或人工改动写坏，
 * 越界值会让请求在服务端整批 400。条数与长度都取与服务端 schema 同一份常量，
 * 避免「界面存得下、请求被拒」。
 */
function normalize(row: BangumiSearchRow | undefined, kind: BangumiSearchScope['kind']): BangumiSearchPreferences {
	if (!row) {
		return defaults();
	}
	const searchPages = row.searchPages;
	return {
		searchPages:
			Number.isInteger(searchPages) &&
			searchPages >= BANGUMI_SEARCH_PAGES_MIN &&
			searchPages <= BANGUMI_SEARCH_PAGES_MAX
				? searchPages
				: DEFAULT_BANGUMI_SEARCH_PAGES,
		memberKeywords:
			kind === 'series' ? strings(row.memberKeywords, BANGUMI_MEMBER_KEYWORDS_MAX, HINT_MAX_LENGTH) : [],
		customKeywords: strings(row.customKeywords, BANGUMI_CUSTOM_KEYWORDS_MAX, BANGUMI_KEYWORD_MAX_LENGTH),
		matchHint: hintText(row.matchHint),
		alignHint: hintText(row.alignHint),
	};
}

/** 落盘值可能是旧版本没有该列、或人工改坏的非字符串：一律按未填写处理，超长截断 */
function hintText(value: unknown) {
	return typeof value === 'string' ? value.slice(0, HINT_MAX_LENGTH) : '';
}

/**
 * 读取某个范围的检索偏好。
 *
 * 走 `@/storage` 的表接口：浏览器落 IndexedDB，壳内落原生 SQLite，
 * localStorage 只在 IndexedDB 不可用时由存储层兜底，这里不感知引擎。
 */
export async function readBangumiSearchPreferences(scope: BangumiSearchScope): Promise<BangumiSearchPreferences> {
	try {
		const database = await getStorageDatabase();
		const row = await database.table<BangumiSearchRow>(STORAGE_TABLE.bangumiSearch).get(keyOf(scope));
		return normalize(row, scope.kind);
	} catch {
		return defaults();
	}
}

/** 写入某个范围的检索偏好；失败只影响下次恢复，不打断同步流程。 */
export async function saveBangumiSearchPreferences(
	scope: BangumiSearchScope,
	value: BangumiSearchPreferences,
): Promise<void> {
	const row: BangumiSearchRow = {
		key: keyOf(scope),
		kind: scope.kind,
		scopeId: scope.id,
		searchPages: value.searchPages,
		// 季级写入时直接丢弃：留着只会让下一个读的人以为它生效
		memberKeywords: scope.kind === 'series' ? [...value.memberKeywords] : [],
		customKeywords: [...value.customKeywords],
		matchHint: value.matchHint,
		alignHint: value.alignHint,
	};
	try {
		const database = await getStorageDatabase();
		await database.table<BangumiSearchRow>(STORAGE_TABLE.bangumiSearch).set(row);
	} catch {
		// 存储不可用（隐私模式、配额满）不影响本次同步
	}
}
