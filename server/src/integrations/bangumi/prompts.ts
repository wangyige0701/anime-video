/**
 * 与模型交互的输入构造与输出校验。
 *
 * 这里定义「给模型看什么」和「模型应该返回什么」，两侧都必须是可单测的纯函数：
 * 提示词一旦和业务逻辑搅在一起，调整一句话就可能悄悄改变落库结果。
 *
 * 两个任务：
 * 1. **季映射**：本地季目录 → Bangumi 条目（split cour 一个季可能对应多个条目）；
 * 2. **集对齐**：本地文件 → 官方剧集，仅用于取标题，不参与排序。
 */
import { isUndefined } from '@wang-yige/utils';
import type { EpisodeKind } from '~shared/episode-kind';
import { normalizeEpisodeKind } from '~shared/episode-kind';
import type { ChatMessage } from '../ai/client';
import type { OfficialEpisode } from './align';

/** 一个本地季目录的摘要，只传模型需要判断的字段 */
export interface LocalSeasonSummary {
	/** 季别名 s1、s2……模型用它回传结果 */
	alias: string;
	/** 相对系列目录的路径，例如 `无职转生/第1季` */
	relativePath: string;
	fileCount: number;
	/** 无法解析集号且带特别篇标记的文件数 */
	specialCount: number;
	/** 用于判断命名风格的样例文件名 */
	sampleFiles: string[];
}

export interface MatchCandidate {
	id: number;
	name: string;
	nameCn: string;
	date?: string;
	eps?: number;
	/** 平台：TV / OVA / 剧场版等，供查看请求数据时区分额外条目 */
	platform?: string;
}

/** 输出协议只在 system 末尾出现一次；user 只放输入数据，不重复指令 */
const JSON_ONLY = '只输出JSON，无解释/代码块：';

export const MATCH_SYSTEM = `季目录→Bangumi条目匹配：每季定order与subjectIds。

输入：series=系列标题；seasons=[[季别名,目录路径,文件数,特别篇数,[3样例文件名]]]；candidates=[[条目id,原名,中文名,首播日,本篇话数]]。

规则：
- order：该季在作品内的时间顺序，从1起，覆盖1..N且不重复。
- subjectIds：该季条目id（按播出顺序）；单条目1个，分割放送多部分全列（≤3）；仅用candidates中id，不编造。
- 匹配优先级：①条目名（原名/中文名）与系列标题、季目录名的语义对应（忽略标点、间隔号、空格、全半角差异）；②目录名里的季序/「第N季」等含义；③首播日先后；④文件数仅辅助——本地可能缺集、未播完或只收部分集，fileCount 明显小于 eps 属正常，不得仅因话数差大判不匹配（eps=0 表示未定/未知，不作比较）。
- 同名候选：标题完全相同或高度对应时优先选正传本篇，排除标题含迷你/短片/Q版/总集篇/剧场版等派生条目；同一作品的分割放送各部分按播出顺序全列。
- 不同季可共用前缀，区分「第2部分」等分割放送；文件数与话数之和的矛盾只用于候选间择一，不作为否定明确标题对应的理由。
- 只有候选与系列/季标题语义明显无关，或等价候选无法区分时才留空subjectIds；存在明确标题对应必须给出id；拿不准在notes说明。

${JSON_ONLY}{"seasons":[{"alias":"s1","order":1,"subjectIds":[123]}],"notes":""}`;

export const ALIGN_SYSTEM = `本地文件→官方剧集（或null）；一文件含连续多集时合并标题。

输入：f=[[id,文件名,集号(-1=解析不出)]]（播放顺序；集号由文件名解析，仅提示、非官方集号）；o=官方集：正片[id,集号,标题]，其余[id,标记,序号,标题]（标记sp=特别篇/ova/oad/剧场版等），顺序即播出顺序（正片在前、独立条目在后）。

规则：
1. 只定「文件→官方集」，不定播放顺序。
2. 文件名常为发布组原名，数字是其编号习惯；官方无此集号勿硬套，按标题语义与其他文件相对位置判断。
3. 文件名含 特别篇/SP/OVA/OAD/番外 或属独立条目（ova/oad/剧场版等）时，勿仅凭编号判正片：按语义找对应标记官方集，无则null，不塞给正片。
4. 非正片官方集各有编号（常从0/1起）：勿因同序号配给正片；本地文件少于正片数时优先视为缺集，不拿额外集补位。
5. 文件数≠正片数可能是缺集或一文件多集：仅文件名写明连续区间（01-03、S01E01-E03）才用数组，否则单集。
6. f每个id都须在map：单个o的id、id数组或null；每个o的id最多用一次。
7. 不按位置平移：缺失留空，后续保留真实集号。
8. 拿不准给null，并在reason指出哪些不确定。
9. 数组文件在titles给合并标题：保留各集要点、作品名重复只留一次、用「／」连接、不编造、≤80字。

${JSON_ONLY}{"map":{"f1":"k1"},"titles":{"f1":"..."},"reason":""}`;

/**
 * 用户补充说明的附加规则，**只在真的填了说明时拼进 system**。
 *
 * 不能写进上面的固定提示词：那等于告诉每一次请求「这里可能有人类干预」，
 * 没有说明的首轮匹配也会被这段规则影响。
 *
 * 规则本身是「遵守但不得越界」：说明只修正对应关系，不能改写输入事实，
 * 也不能突破候选条目 / 官方集的取值范围——否则一次笔误就能让模型编出不存在的条目。
 */
const MATCH_HINT_RULES = `补充说明修正「本地季→Bangumi条目」对应关系：优先照办，但只能用candidates中的条目id；说明提及候选外的条目时忽略该说法、保持原判断、不编造；不得改变输入事实（文件数、话数、首播日），冲突以事实为准。`;

const ALIGN_HINT_RULES = `补充说明修正「本地文件→官方剧集」归属：优先照办，但只能用o中出现过的集；不得改变输入事实（文件名、集号、官方标题），冲突以事实为准；播放顺序由服务端按有效集数排（有集数的按集数升序在前，其余依次在后），不由你回传顺序；要求给文件标记集类型（特别篇/OVA/OAD/自定义短文案）时，在JSON加"kinds":{"f8":"ova"}，键须为输入文件编号，未要求不输出该字段，kinds不影响map归属；说明明确要求指定某文件的集数数字（如「序章集数标为第0集」）时，加"numbers":{"f8":0}，键须为输入文件编号、值为非负数字，未明确要求不输出；默认正片写官方集号、非正片不写，numbers按说明覆盖该默认并决定其排序位置，不影响map归属；「不要取集号/不要写集数数字」不是改归属：非正片（特别篇/OVA/OAD/剧场版等）本就不写集数数字，给出正确归属与kinds即可。`;

/** 追加在 system 末尾；`hint` 已由调用方 trim 过，必然非空 */
function appendHint(system: string, rules: string, hint: string) {
	return `${system}\n\n${rules}\n\n用户补充说明：${hint}`;
}

export function buildMatchMessages(
	seriesTitle: string,
	seasons: LocalSeasonSummary[],
	candidates: MatchCandidate[],
	hint?: string,
): ChatMessage[] {
	// 紧凑数组：键名在几十条记录上是纯开销，位置数组能压掉大半输入
	const payload = {
		series: seriesTitle,
		seasons: seasons.map((season) => [
			season.alias,
			season.relativePath,
			season.fileCount,
			season.specialCount,
			season.sampleFiles,
		]),
		candidates: candidates.map((item) => [item.id, item.name, item.nameCn, item.date ?? '', item.eps ?? 0]),
	};
	return [
		// 没有说明时不追加任何规则；输出格式只在 system 写一次，user 只放数据
		{ role: 'system', content: hint ? appendHint(MATCH_SYSTEM, MATCH_HINT_RULES, hint) : MATCH_SYSTEM },
		{ role: 'user', content: JSON.stringify(payload) },
	];
}

/** 构造集对齐输入：文件名与截图顺序一致，模型用 f1..fN 回传 */
export function buildAlignMessages(
	seasonPath: string,
	files: string[],
	official: OfficialEpisode[],
	episodeNumber: (fileName: string) => number | undefined,
	hint?: string,
): ChatMessage[] {
	const payload = {
		season: seasonPath,
		localFiles: files.map((fileName, index) => [`f${index + 1}`, fileName, episodeNumber(fileName) ?? -1]),
		official: official.map((item, index) => {
			if (item.kind === 'main') {
				return [`k${index + 1}`, item.sort, item.title];
			}
			return [`k${index + 1}`, item.kind === 'special' ? 'sp' : item.kind, item.sort, item.title];
		}),
	};
	return [
		// 同 `buildMatchMessages`：没有说明时不追加规则，输出格式只在 system 写一次
		{ role: 'system', content: hint ? appendHint(ALIGN_SYSTEM, ALIGN_HINT_RULES, hint) : ALIGN_SYSTEM },
		{ role: 'user', content: JSON.stringify(payload) },
	];
}

export interface SeasonMatch {
	alias: string;
	/** 季在作品中的时间顺序，从 1 开始 */
	order: number | undefined;
	/** 该季对应的条目 id，按播出顺序 */
	subjectIds: number[];
}

export interface MatchResult {
	seasons: SeasonMatch[];
	notes: string;
	warnings: string[];
}

/**
 * 校验季映射结果。
 *
 * 只做结构性校验：别名存在且不重复、id 不超过 3 个、id 在候选集合内、order 是 1..N 的排列。
 * 具体某季配哪个条目属于内容判断，交给用户在预览里确认，这里不臆测。
 */
export function parseMatchResult(content: unknown, seasons: LocalSeasonSummary[], candidateIds: number[]): MatchResult {
	const warnings: string[] = [];
	const aliases = new Set(seasons.map((season) => season.alias));
	const allowed = new Set(candidateIds);
	const list = Array.isArray((content as { seasons?: unknown })?.seasons)
		? ((content as { seasons: unknown[] }).seasons as Array<Record<string, unknown>>)
		: [];

	const byAlias = new Map<string, Record<string, unknown>>();
	for (const item of list) {
		const alias = typeof item?.alias === 'string' ? item.alias : '';
		if (!aliases.has(alias)) {
			warnings.push(`AI 返回未知季别名：${alias || '(空)'}`);
			continue;
		}
		if (byAlias.has(alias)) {
			warnings.push(`AI 重复返回季：${alias}`);
			continue;
		}
		byAlias.set(alias, item);
	}

	const usedIds = new Map<number, string>();
	const usedOrders = new Map<number, string>();
	const result: SeasonMatch[] = [];
	for (const season of seasons) {
		const item = byAlias.get(season.alias);
		const rawIds = Array.isArray(item?.subjectIds) ? (item!.subjectIds as unknown[]) : [];
		const ids: number[] = [];
		for (const value of rawIds) {
			if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
				continue;
			}
			if (!allowed.has(value)) {
				warnings.push(`条目 ${value} 不在候选列表中，已忽略`);
				continue;
			}
			if (usedIds.has(value)) {
				warnings.push(`条目 ${value} 被同时分配给 ${usedIds.get(value)} 与 ${season.relativePath}`);
				continue;
			}
			usedIds.set(value, season.relativePath);
			ids.push(value);
		}
		if (ids.length > 3) {
			warnings.push(`${season.relativePath}：给出 ${ids.length} 个条目，超过 3 个上限，已截断`);
		}
		const order = typeof item?.order === 'number' && Number.isInteger(item.order) ? item.order : void 0;
		if (!isUndefined(order)) {
			if (usedOrders.has(order)) {
				warnings.push(`order ${order} 重复：${usedOrders.get(order)} 与 ${season.relativePath}`);
			} else {
				usedOrders.set(order, season.relativePath);
			}
		}
		if (!ids.length) {
			warnings.push(`${season.relativePath}：未匹配到条目，需要手动指定`);
		}
		result.push({ alias: season.alias, order, subjectIds: ids.slice(0, 3) });
	}

	// order 必须是 1..N 的排列，否则季顺序不可信，交给前端按目录顺序兜底
	const orders = result.map((item) => item.order);
	const expected = seasons.map((_, index) => index + 1);
	const orderValid =
		orders.every((order) => !isUndefined(order)) &&
		[...orders].sort((a, b) => a! - b!).every((order, index) => order === expected[index]);
	if (!orderValid) {
		warnings.push('季顺序不是 1..N 的完整排列，已按目录顺序排列，请手动确认');
	}

	const notes =
		typeof (content as { notes?: unknown })?.notes === 'string' ? (content as { notes: string }).notes.trim() : '';
	return { seasons: result, notes, warnings };
}

/** 合并标题的长度上限：日语标题本身偏长，只做防御性判断，不做裁剪 */
const MAX_MERGED_TITLE = 120;

export interface AlignResult {
	/** 文件名 → 官方剧集；null 表示模型认为无对应 */
	map: Map<string, OfficialEpisode | null>;
	/** 合并集：文件名 → 覆盖的多集，仅当一个文件对应 2 集以上时出现 */
	merged: Map<string, OfficialEpisode[]>;
	/** 合并集标题：文件名 → 模型给出的合并结果；模型没给标题的合并不在此表 */
	titles: Map<string, string>;
	/** 文件名 → 模型按补充说明指定的集类型；只含非 main 的有效值 */
	kinds: Map<string, EpisodeKind>;
	/** 文件名 → 模型按补充说明显式指定的集数数字（可为 0 或小数）；未指定时不在表中 */
	numbers: Map<string, number>;
	reason: string;
	warnings: string[];
}

/**
 * 校验集对齐结果：每个本地文件恰好出现一次，官方集不被重复使用，返回值在集合内。
 *
 * 与季映射不同，这里不要求「全部官方集都被用上」——缺集是正常状态，
 * 只要每个文件都有明确结论即可。
 *
 * 值可以是单个 k 键、k 键数组或 null。数组表示「这个文件装了连续几集」，
 * 判断与合并标题都由模型负责；数组里任一项不合法时整条按「无对应」处理，不做部分采纳。
 */
export function parseAlignResult(content: unknown, files: string[], official: OfficialEpisode[]): AlignResult {
	const warnings: string[] = [];
	const map = new Map<string, OfficialEpisode | null>();
	const merged = new Map<string, OfficialEpisode[]>();
	const titles = new Map<string, string>();
	const kinds = new Map<string, EpisodeKind>();
	const numbers = new Map<string, number>();
	const raw = (content as { map?: unknown })?.map;
	if (!raw || typeof raw !== 'object') {
		return { map, merged, titles, kinds, numbers, reason: '', warnings: ['AI 未返回 map 对象'] };
	}
	// 模型回传的是 k1..kN，这里先建索引，避免按 id 反查时退化成 O(n²)
	const byEpisodeKey = new Map<string, OfficialEpisode>();
	official.forEach((episode, index) => byEpisodeKey.set(`k${index + 1}`, episode));
	const rawTitles = (content as { titles?: unknown })?.titles;
	const mergedTitles = (rawTitles && typeof rawTitles === 'object' ? rawTitles : {}) as Record<string, unknown>;

	const byFileId = new Map<string, string[]>();
	for (const [fileId, value] of Object.entries(raw as Record<string, unknown>)) {
		// null 是提示词约定的「无对应」，不告警
		if (value === null) {
			byFileId.set(fileId, []);
			continue;
		}
		if (typeof value === 'string') {
			byFileId.set(fileId, [value]);
			continue;
		}
		if (Array.isArray(value) && value.every((item) => typeof item === 'string')) {
			byFileId.set(fileId, value as string[]);
			continue;
		}
		warnings.push(`${fileId} 的返回值不是官方集 id，已忽略`);
	}

	const usedEpisode = new Set<string>();
	for (let index = 0; index < files.length; index++) {
		const fileId = `f${index + 1}`;
		const fileName = files[index]!;
		const keys = byFileId.get(fileId);
		if (isUndefined(keys)) {
			warnings.push(`${fileName} 未出现在 map 中，视为无对应`);
			map.set(fileName, null);
			continue;
		}
		if (!keys.length) {
			map.set(fileName, null);
			continue;
		}
		const episodes: OfficialEpisode[] = [];
		let invalid = false;
		for (const key of keys) {
			const matched = byEpisodeKey.get(key);
			if (!matched) {
				warnings.push(`${fileName} 指向不存在的官方集 ${key}，视为无对应`);
				invalid = true;
				break;
			}
			if (usedEpisode.has(key) || episodes.some((item) => item.episodeId === matched.episodeId)) {
				warnings.push(`官方集 ${key} 被重复分配，${fileName} 视为无对应`);
				invalid = true;
				break;
			}
			episodes.push(matched);
		}
		if (invalid) {
			map.set(fileName, null);
			continue;
		}
		for (const key of keys) {
			usedEpisode.add(key);
		}
		map.set(fileName, episodes[0]!);
		if (episodes.length > 1) {
			merged.set(fileName, episodes);
			const value = mergedTitles[fileId];
			const title = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
			if (title && title.length <= MAX_MERGED_TITLE) {
				titles.set(fileName, title);
			} else {
				warnings.push(`${fileName} 判定为 ${episodes.length} 集合并，但没有可用的合并标题，将用首集标题`);
			}
		}
	}
	const fileByKey = new Map(files.map((fileName, index) => [`f${index + 1}`, fileName]));
	// 集类型标记只认输入里出现过的文件编号，且只对已对应到官方集的文件生效
	const rawKinds = (content as { kinds?: unknown })?.kinds;
	if (rawKinds && typeof rawKinds === 'object' && !Array.isArray(rawKinds)) {
		for (const [fileId, value] of Object.entries(rawKinds as Record<string, unknown>)) {
			const fileName = fileByKey.get(fileId);
			if (!fileName) {
				warnings.push(`kinds 指向未知文件编号 ${fileId}，已忽略`);
				continue;
			}
			if (typeof value !== 'string') {
				continue;
			}
			const text = value.trim();
			if (!text) {
				continue;
			}
			// 提示词约定使用预设值；模型偶尔回 sp / OVA 这类简写，统一归一到预设值
			const kind = normalizeEpisodeKind(text.toLowerCase() === 'sp' ? 'special' : text);
			if (kind === 'main' || !map.get(fileName)) {
				continue;
			}
			kinds.set(fileName, kind);
		}
	}
	// 集数数字只采纳说明明确指定的非负数字（含 0）；未对应到官方集的文件不写集号
	const rawNumbers = (content as { numbers?: unknown })?.numbers;
	if (rawNumbers && typeof rawNumbers === 'object' && !Array.isArray(rawNumbers)) {
		for (const [fileId, value] of Object.entries(rawNumbers as Record<string, unknown>)) {
			const fileName = fileByKey.get(fileId);
			if (!fileName) {
				warnings.push(`numbers 指向未知文件编号 ${fileId}，已忽略`);
				continue;
			}
			if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
				warnings.push(`${fileId} 的集数数字不是非负数字，已忽略`);
				continue;
			}
			if (!map.get(fileName)) {
				continue;
			}
			numbers.set(fileName, value);
		}
	}
	const reason =
		typeof (content as { reason?: unknown })?.reason === 'string'
			? (content as { reason: string }).reason.trim()
			: '';
	return { map, merged, titles, kinds, numbers, reason, warnings };
}
