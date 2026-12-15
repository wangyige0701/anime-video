import type { EpisodeKind } from '~shared/episode-kind';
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
 * 两个适配都不动数据：
 * - 系列级形状只剩「一季」，勾选与差异比较本来就是按季计算的；
 * - 提交前把 `seasons[0]` 拆出来，季级 `apply` 的请求体就是平铺的一个季。
 */

/** 把季级预览结果包装成系列级形状（只有一季），供勾选与差异比较复用 */
export function toSeriesPreviewResult(result: BangumiSeasonPreviewResult): BangumiPreviewResult {
	return {
		seriesId: result.seriesId,
		seasons: [result.season],
		subjects: result.subjects,
		subjectRequests: result.subjectRequests,
		warnings: result.warnings,
	};
}

/**
 * 季级快照。
 *
 * 复用 `buildCurrentSnapshot()`：季段就是这一季的当前值；系列主节点图集为空
 * （季级同步不写主节点图集），因此不会被勾选。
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
	episodes: Array<{ id: string; title: string; kind: EpisodeKind; episodeNumberEnd?: number }>;
}): BangumiCurrentSnapshot {
	const source: BangumiSnapshotSource = {
		images: [],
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
