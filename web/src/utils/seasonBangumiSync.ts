import type {
	BangumiApplyInput,
	BangumiMatchResult,
	BangumiPreviewResult,
	BangumiPreviewSeason,
	BangumiSeasonPreviewResult,
} from '@/@types/bangumi-sync';
import type { BangumiCurrentSnapshot, BangumiSnapshotSource } from '@/utils/bangumiSync';
import { buildCurrentSnapshot } from '@/utils/bangumiSync';

/**
 * 季级同步的适配层。
 *
 * 服务端季级接口返回的是「一个季」，而勾选与差异比较（`createSelection()` / `diffPreview()` /
 * `buildApplyInput()`）都按「系列 + 若干季」的形状写成。这里只做形状适配，
 * 让季级同步复用同一套勾选逻辑，而不是再写一份。
 *
 * 三个适配都不动数据：
 * - 系列段填空值，季级本来就不写系列字段，`diffPreview()` 会把它全部判成「相同」；
 * - 提交前把 `seasons[0]` 拆出来，季级 `apply` 的请求体就是平铺的一个季。
 */

/** 系列段的空值：季级预览没有系列资料，留空才不会让人误以为能写系列 */
const EMPTY_SERIES: BangumiPreviewResult['series'] = {
	title: '',
	description: '',
	date: null,
	status: 0,
	types: [],
	typesMatched: [],
	typesUnmatched: [],
};

/** 把季级预览结果包装成系列级形状（只有一季），供勾选与差异比较复用 */
export function toSeriesPreviewResult(result: BangumiSeasonPreviewResult): BangumiPreviewResult {
	return {
		seriesId: result.seriesId,
		series: { ...EMPTY_SERIES },
		seasons: [result.season],
		subjects: result.subjects,
		warnings: result.warnings,
	};
}

/**
 * 季级快照。
 *
 * 复用 `buildCurrentSnapshot()`：系列段给空值（季级不写系列字段），
 * 季段就是这一季的当前值。系列段与空预览比较后恒为「相同」，因此不会被勾选。
 */
export function buildSeasonSnapshot(season: {
	id: string;
	title: string;
	description: string;
	date?: Array<number | undefined> | null;
	status: number;
	types: number[];
	asEntry: boolean;
	subjectIds: number[];
	images?: string[];
	episodes: Array<{ id: string; title: string; kind: 'main' | 'special' }>;
}): BangumiCurrentSnapshot {
	const source: BangumiSnapshotSource = {
		title: '',
		description: '',
		date: [],
		status: 0,
		types: [],
		seasons: [season],
	};
	return buildCurrentSnapshot(source);
}

/**
 * 从系列级形状的提交里取出这一季的写入项。
 *
 * 返回 `null` 表示「没有任何实际改动」，调用方据此跳过请求：
 * 只有 `seasonId` 的项在服务端也只是一次空写入。
 */
export function flattenSeasonApply(input: BangumiApplyInput): NonNullable<BangumiApplyInput['seasons']>[number] | null {
	const item = input.seasons?.[0];
	if (!item || Object.keys(item).length <= 1) {
		return null;
	}
	return item;
}

/** 匹配结果里这一季的建议条目；没有季（异常返回）时为空数组 */
export function subjectIdsOfMatch(match: BangumiMatchResult | null, seasonId: string): number[] {
	return match?.seasons.find((season) => season.seasonId === seasonId)?.subjectIds ?? [];
}

/** 便于测试与调用方判空：预览里必须有这一季 */
export function seasonOfPreview(preview: BangumiPreviewResult): BangumiPreviewSeason | null {
	return preview.seasons[0] ?? null;
}
