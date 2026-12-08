import type {
	BangumiMatchResult,
	BangumiMatchSeason,
	BangumiPreviewResult,
	BangumiSearchProgress,
	BangumiSearchProgressEvent,
} from '@/@types/bangumi-sync';
import type {
	BangumiCurrentSnapshot,
	BangumiPreviewDiff,
	BangumiSelection,
	BangumiSeriesSelection,
} from '@/utils/bangumiSync';
import type { ImagePick } from '@/utils/bangumiImagePick';
import { computed, ref } from 'vue';
import { useVueStatusRef } from 'status-ref/vue';
import { DEFAULT_BANGUMI_SEARCH_PAGES } from '~shared/bangumi-search';
import { getSeriesStatusName } from '~shared/series-status';
import { getSeriesTypeName } from '~shared/series-types';
import { EVENT_NAMES } from '~shared/events';
import type { BangumiApplyInput, BangumiImageDownloadResult, BangumiImageSize } from '@/@types/bangumi-sync';
import { subscribe } from '@/event/bus';
import {
	applyImagePicks,
	collectDownloadGroups,
	countChangedImagePicks,
	mapDownloadResults,
	prefillImagePicks,
	SERIES_IMAGE_NODE,
} from '@/utils/bangumiImagePick';
import {
	buildApplyInput,
	buildSeasonMapping,
	createSelection,
	describeAlignment,
	describeSearchProgress,
	describeSelectionSummary,
	describeSyncFooter,
	diffPreview,
	summarizeSelection,
} from '@/utils/bangumiSync';

/**
 * 同步范围：系列（合并组）或单个季。
 *
 * 流程本身（匹配 → 预览 → 勾选 → 写入）与范围无关，差别只在三件事：
 * 调哪组接口、检索进度的过滤键、以及「要不要处理系列字段与合并成员」。
 * 把这些收进一个对象而不是在流程里写 `if (kind === ...)`，是为了避免两条分支
 * 各自演化出不同的勾选规则。
 */
export interface BangumiSyncScope {
	kind: 'series' | 'season';
	/**
	 * 检索进度与补充说明额度的键。
	 *
	 * 服务端按请求路径上的 id 记进度（系列级是系列 id，季级是季 id），
	 * 事件载荷的字段名历史原因仍叫 `seriesId`，这里只当「键」用。
	 */
	key: string;
	/** 打开对话框时的本地快照，勾选与差异比较都基于它 */
	snapshot: BangumiCurrentSnapshot;
	/**
	 * 主系列 id。
	 *
	 * 主节点的图片与系列字段都归它；季节点用自己的系列（预览里的 `seriesId`），
	 * 合并组里成员季有自己的目录与 `.img`。
	 */
	seriesId: string;
	/**
	 * 主系列的目录绝对路径。
	 *
	 * 图片面板要把 `.img/x.jpg` 拼成可展示的地址；成员季用自己的目录（见预览里的
	 * `seriesPath`），主节点才用这一个。
	 */
	seriesPath: string;
	match(options: { hint?: string; searchPages?: number; memberKeywords?: string[] }): Promise<BangumiMatchResult>;
	preview(mapping: Array<{ seasonId: string; subjectIds: number[] }>, hint?: string): Promise<BangumiPreviewResult>;
	apply(input: BangumiApplyInput): Promise<unknown>;
	/** 批量下载封面：只落文件，引用由随后的 `apply` 一起写入。`seriesId` 是目标目录所属系列（成员季传自己的） */
	downloadImages(
		seriesId: string,
		subjectIds: number[],
		sizes: BangumiImageSize[],
	): Promise<BangumiImageDownloadResult>;
}

/** 对话框传进来的入参：范围对象 */
export interface BangumiSyncInput {
	scope: BangumiSyncScope;
}

/** 系列字段一行：当前值、预览值以及两者是否一致 */
export interface BangumiSeriesField {
	key: keyof BangumiSeriesSelection;
	label: string;
	from: string;
	to: string;
	same: boolean;
}

/** 季资料一行的字段（`title` 与其余资料字段共用同一套展示） */
export type BangumiProfileFieldKey = 'title' | 'description' | 'date' | 'status' | 'types';

export interface BangumiProfileField {
	key: BangumiProfileFieldKey;
	label: string;
	from: string;
	to: string;
	same: boolean;
	checked: boolean;
}

/** 资料步骤的一季：字段清单 + 归属开关 */
export interface BangumiSeasonProfileRow {
	seasonId: string;
	path: string;
	alignment: string;
	fields: BangumiProfileField[];
	/** 已经独立展示：开关禁用，不需要再写 */
	entrySame: boolean;
	entryChecked: boolean;
	/** 这个节点已选图片的缩略图地址（顺序即最终顺序） */
	imageUrls: string[];
	warnings: string[];
}

/** 提示列表最多显示的条数，超出部分只提示数量，避免日志占满对话框 */
const NOTE_LIMIT = 6;

function emptySelection(): BangumiSelection {
	return {
		series: { title: false, description: false, date: false, status: false, types: false },
		seasons: [],
	};
}

/** 空说明等于没填：不往请求里塞空字符串，服务端 `normalizeHint()` 也是同一套判断 */
function compactHint(value: string) {
	const text = value.trim();
	return text ? text : void 0;
}

/**
 * Bangumi 同步对话框的状态与流程。
 *
 * 三步请求（match → preview → apply）与其派生状态都集中在这里，组件只负责渲染与转发事件：
 * - `match` 结果复制成可编辑镜像，用户改写的条目不能直接落在接口返回值上；
 * - 每次预览都重新对比快照，`diff` 决定哪些项禁用勾选；
 * - `submit()` 只负责发请求并返回写入数量，成功后的关闭与刷新交给调用方，
 *   这样对话框内容不认识详情页，也不认识路由。
 *
 * 对话框每次都重新挂载，所以这里不需要重置逻辑：状态随应用销毁一起释放。
 */
export function useBangumiSync(props: BangumiSyncInput) {
	const status = useVueStatusRef('matching', 'previewing', 'applying');
	/** 是否已手动开始：打开面板只是说明，检索要用户再确认一次 */
	const started = ref(false);
	/** 0 = 匹配季与条目，1 = 确认资料，2 = 确认剧集 */
	const step = ref(0);
	const match = ref<BangumiMatchResult | null>(null);
	const preview = ref<BangumiPreviewResult | null>(null);
	/** 预览与本地数据的逐项对比，用于把「无变化」的项排除在勾选之外 */
	const diff = ref<BangumiPreviewDiff | null>(null);
	/** 匹配结果的本地可编辑镜像，季与条目的对应关系由用户确认 */
	const seasons = ref<BangumiMatchSeason[]>([]);
	/**
	 * 两步各有一份补充说明。
	 *
	 * 不共用一个字段：匹配阶段纠的是「季 → 条目」，对齐阶段纠的是「文件 → 官方集」，
	 * 一句说明只对其中一步有意义。共用会让第一步的说明在生成预览时被当成对齐依据，
	 * 白白为每一季多调一次模型。
	 */
	const matchHint = ref('');
	const alignHint = ref('');
	/**
	 * 本次检索每个关键词翻几页。
	 *
	 * 不写进全局设置：候选规模取决于这个名字有多少同名作品，逐次选择更合适。
	 * 重新匹配用的就是当前值，改完直接点页脚按钮即可。
	 */
	const searchPages = ref(DEFAULT_BANGUMI_SEARCH_PAGES);
	/**
	 * 额外纳入搜索的合并成员标题（多选）。
	 *
	 * 默认空：成员名字多数时候与主系列重复，多搜一个就是多一份请求与候选 token。
	 * 但成员不总是同义——续作换名、OVA 是独立条目时不搜就搜不到，所以只能逐个勾选。
	 */
	const memberKeywords = ref<string[]>([]);
	/** 匹配中的检索进度；由 `bangumi.match.progress` 事件推来，请求结束清空 */
	const progress = ref<BangumiSearchProgress | null>(null);
	/** 进度订阅；每次匹配开始时重新订阅，结束退订，不跨请求存活 */
	let unsubscribeProgress: (() => void) | undefined;
	const selection = ref<BangumiSelection>(emptySelection());
	/**
	 * 每个节点的图片选择，键为 `series` 或季 id；数组顺序即最终图集顺序。
	 *
	 * 只保存「用户选了什么」，远程图尚未下载——下载发生在点「开始同步」之后，
	 * 这样用户可以在面板里反复调整而不产生任何请求。
	 */
	const imagePicks = ref<Record<string, ImagePick[]>>({});
	/** 上次提交里没能下载下来的图片说明；非空时留在对话框提示重试 */
	const imageFailures = ref<string[]>([]);

	/** 任何一步请求进行中都算忙碌：此时关闭对话框会让请求结果无处落地 */
	const busy = computed(() => status.matching || status.previewing || status.applying);
	const candidates = computed(() => match.value?.candidates ?? []);
	const mappedCount = computed(() => seasons.value.filter((season) => season.subjectIds.length).length);
	/** 进度文案：字符串拼装在纯函数里，组件只负责渲染 */
	const progressText = computed(() => describeSearchProgress(progress.value));
	const applyInput = computed(() => (preview.value ? buildApplyInput(preview.value, selection.value) : {}));
	const summary = computed(() => {
		const base = summarizeSelection(applyInput.value);
		// 图片选区和当前图集一样时不算写入：预填之后每个节点都有选择，
		// 按选择总数计会让「什么都没改」也显示「图片 N 张」
		const images = countChangedImagePicks(imagePicks.value, props.scope.snapshot);
		return images ? { ...base, images, total: base.total + images } : base;
	});
	const summaryText = computed(() => describeSelectionSummary(summary.value));
	const footer = computed(() =>
		describeSyncFooter({
			started: started.value,
			step: step.value,
			matching: status.matching,
			previewing: status.previewing,
			applying: status.applying,
			mappedCount: mappedCount.value,
			total: summary.value.total,
		}),
	);

	const matchNotes = computed(() => {
		const result = match.value;
		if (!result) {
			return [];
		}
		const notes = [...result.warnings];
		if (result.notes) {
			notes.push(result.notes);
		}
		if (notes.length > NOTE_LIMIT) {
			return [...notes.slice(0, NOTE_LIMIT), `还有 ${notes.length - NOTE_LIMIT} 条提示`];
		}
		return notes;
	});

	/**
	 * 系列字段的「当前 → 改为」。
	 *
	 * 当前值取打开对话框时的快照，预览值取接口结果：两者都来自外部，
	 * 对话框不再注入详情页的响应式系列对象，卸载后也不会有人往已销毁的视图里写数据。
	 */
	const seriesFields = computed<BangumiSeriesField[]>(() => {
		const data = preview.value;
		if (!data) {
			return [];
		}
		const current = props.scope.snapshot.series;
		const same = diff.value?.series;
		return [
			{
				key: 'title',
				label: '标题',
				from: current.title || '空',
				to: data.series.title || '空',
				same: !!same?.title,
			},
			{
				key: 'description',
				label: '剧情简介',
				from: current.description || '空',
				to: data.series.description || '空',
				same: !!same?.description,
			},
			{
				key: 'date',
				label: '上线时间',
				from: formatDate(current.date),
				to: formatDate(data.series.date),
				same: !!same?.date,
			},
			{
				key: 'status',
				label: '状态',
				from: getSeriesStatusName(current.status) || '未设置',
				to: getSeriesStatusName(data.series.status) || '未设置',
				same: !!same?.status,
			},
			{
				key: 'types',
				label: '类型',
				from: formatTypes(current.types),
				to: formatTypes(data.series.types),
				same: !!same?.types,
			},
		];
	});

	/** 主节点已选图片的缩略图地址（顺序即最终顺序） */
	const seriesImageUrls = computed(() => (imagePicks.value[SERIES_IMAGE_NODE] ?? []).map((pick) => pick.url));

	/** 系列字段里有几项会被覆盖：分组标题用它说明「其余保持当前值」 */
	const seriesChangedCount = computed(() => seriesFields.value.filter((field) => !field.same).length);

	/**
	 * 资料步骤的逐季行。
	 *
	 * 字段值、是否一致、是否勾选都在这里拼好，模板只负责渲染：
	 * 组件里不写 `diff?.seasons[index]?.profile.date` 这类嵌套判断。
	 */
	const profileRows = computed<BangumiSeasonProfileRow[]>(() => {
		const data = preview.value;
		if (!data) {
			return [];
		}
		const current = props.scope.snapshot;
		return data.seasons.map((season, index) => {
			const same = diff.value?.seasons[index];
			const picked = selection.value.seasons[index];
			const local = current.seasons.find((item) => item.seasonId === season.seasonId);
			const fields: BangumiProfileField[] = [
				{
					key: 'title',
					label: '季标题',
					from: season.fromTitle || '未命名',
					to: season.title || '空',
					same: !!same?.title,
					checked: !!picked?.title,
				},
				{
					key: 'description',
					label: '季简介',
					from: local?.description || '空',
					to: season.profile.description || '空',
					same: !!same?.description,
					checked: !!picked?.profile.description,
				},
				{
					key: 'date',
					label: '上线时间',
					from: formatDate(local?.date),
					to: formatDate(season.profile.date),
					same: !!same?.date,
					checked: !!picked?.profile.date,
				},
				{
					key: 'types',
					label: '类型',
					from: formatTypes(local?.types ?? []),
					to: formatTypes(season.profile.types),
					same: !!same?.types,
					checked: !!picked?.profile.types,
				},
				{
					key: 'status',
					label: '状态',
					from: getSeriesStatusName(local?.status ?? 0) || '未设置',
					to: getSeriesStatusName(season.profile.status) || '未设置',
					same: !!same?.status,
					checked: !!picked?.profile.status,
				},
			];
			return {
				seasonId: season.seasonId,
				path: season.path || `第 ${index + 1} 季`,
				alignment: describeAlignment(season.alignment),
				fields,
				entrySame: !!same?.entry,
				entryChecked: !!picked?.entry,
				imageUrls: (imagePicks.value[season.seasonId] ?? []).map((pick) => pick.url),
				warnings: season.warnings,
			};
		});
	});

	function formatDate(value?: Array<number | undefined> | null) {
		const year = value?.[0];
		const month = value?.[1];
		if (year && month) {
			return `${year} 年 ${month} 月`;
		}
		return year ? `${year} 年` : '未设置';
	}

	function formatTypes(ids: number[]) {
		return (
			ids
				.map((id) => getSeriesTypeName(id))
				.filter(Boolean)
				.join(' / ') || '未设置'
		);
	}

	/**
	 * 用户确认后开始检索。
	 *
	 * 打开对话框不自动调接口：`match` 会请求 Bangumi、还可能调用模型，
	 * 让用户先看清「要检索哪些季」再决定，比点开就发请求更可控。
	 */
	async function start() {
		if (started.value) {
			return;
		}
		started.value = true;
		await loadMatch();
	}

	/** 退订进度事件并清空状态：请求结束（成功或失败）都不该再显示「正在查第几页」 */
	function stopProgressWatcher() {
		unsubscribeProgress?.();
		unsubscribeProgress = undefined;
		progress.value = null;
	}

	/**
	 * 订阅本次匹配的检索进度。
	 *
	 * `match` 是同步请求、慢的时候要十几秒，期间只有一整块 loading。服务端把进度写成
	 * 事件推给唯一的那条 SSE 连接，这里按 `seriesId` 过滤——多个对话框同时打开也不会串。
	 * 订阅放在请求之前：进度从 begin 事件开始，晚一步就错过第一个关键词。
	 */
	function watchProgress() {
		unsubscribeProgress?.();
		progress.value = null;
		unsubscribeProgress = subscribe<BangumiSearchProgressEvent>(EVENT_NAMES.bangumiMatchProgress, (payload) => {
			if (payload?.seriesId !== props.scope.key) {
				return;
			}
			progress.value = payload.progress;
		});
	}

	async function loadMatch() {
		// 页脚的加载态只靠 CSS 挡住鼠标（Element 的 `is-loading` 是 pointer-events: none），
		// 键盘回车仍能再触发一次；两次 match 会各调一次模型、还会互相顶掉进度订阅
		if (status.matching) {
			return;
		}
		status.onMatching();
		watchProgress();
		try {
			const result = await props.scope.match({
				hint: compactHint(matchHint.value),
				searchPages: searchPages.value,
				memberKeywords: memberKeywords.value,
			});
			match.value = result;
			// 复制一份可编辑的镜像：候选条目要能被用户改写，不能直接改接口返回值
			seasons.value = result.seasons.map((season) => ({ ...season, subjectIds: [...season.subjectIds] }));
		} catch {
			// 请求失败的提示由 API 层统一给出；保留对话框，用户可以就地重试
		} finally {
			status.offMatching();
			stopProgressWatcher();
		}
	}

	/** 修改某个季选中的 Bangumi 条目 */
	function setSubjectIds(index: number, subjectIds: number[]) {
		const season = seasons.value[index];
		if (season) {
			season.subjectIds = subjectIds;
		}
	}

	/** 回到匹配步骤，保留已选条目便于微调 */
	function toMatchStep() {
		step.value = 0;
	}

	async function loadPreview() {
		const mapping = buildSeasonMapping(seasons.value);
		if (!mapping.some((item) => item.subjectIds.length)) {
			return;
		}
		status.onPreviewing();
		try {
			// 说明随请求发出：服务端在有说明时会跳过规则、让模型按说明重新对齐
			const result = await props.scope.preview(mapping, compactHint(alignHint.value));
			const next = diffPreview(result, props.scope.snapshot);
			diff.value = next;
			preview.value = result;
			selection.value = createSelection(result, next);
			// 图片用「当前图集」预填：留空 + 覆盖语义 = 用户只想补一张封面时，
			// 提交会把原有图集整个替换掉。已有选择不动，那是用户改过的。
			imagePicks.value = prefillImagePicks(
				[
					props.scope.kind === 'series' ? SERIES_IMAGE_NODE : null,
					...result.seasons.map((season) => season.seasonId),
				].filter((node): node is string => Boolean(node)),
				props.scope.snapshot,
				imagePicks.value,
			);
			step.value = 1;
		} catch {
			// 保持匹配步骤，用户调整条目后可以再次生成预览
		} finally {
			status.offPreviewing();
		}
	}

	/**
	 * 节点 → 图片的落盘目标（系列 id + 目录）。
	 *
	 * 主节点用主系列；季节点用它**自己**的系列——合并组的成员季有自己的目录与 `.img`，
	 * 季图集引用相对自己那个目录。统一下到主系列时，成员季的引用在它自己的 `.img`
	 * 里不存在，服务端 apply 会整次拒绝（「有图片引用不存在或不在该系列的 .img 内」）。
	 * 预览里带 `seriesId` / `seriesPath` 就是为此；旧数据缺字段时回落主系列，行为与从前一致。
	 */
	function nodeTargetOf(nodeKey: string): { seriesId: string; seriesPath: string } {
		const fallback = { seriesId: props.scope.seriesId, seriesPath: props.scope.seriesPath };
		if (nodeKey === SERIES_IMAGE_NODE) {
			return fallback;
		}
		const season = preview.value?.seasons.find((item) => item.seasonId === nodeKey);
		if (!season) {
			return fallback;
		}
		return {
			seriesId: season.seriesId || fallback.seriesId,
			seriesPath: season.seriesPath || fallback.seriesPath,
		};
	}

	/** 只要系列 id：下载分组与提交时的引用解析都按它查 */
	function nodeSeriesId(nodeKey: string) {
		return nodeTargetOf(nodeKey).seriesId;
	}

	/**
	 * 提交勾选的变更。
	 *
	 * @returns 写入项数；没有勾选任何内容或请求失败时为 `null`
	 */
	async function submit(): Promise<number | null> {
		const current = preview.value;
		if (!current) {
			return null;
		}
		imageFailures.value = [];
		status.onApplying();
		try {
			// 先下载再写入：`apply` 只认已入库的引用，服务端对不存在的引用整次拒绝。
			// 下载失败时提前返回，保持对话框打开——写一半图集比「什么都没写」更难收拾。
			const groups = collectDownloadGroups(imagePicks.value, nodeSeriesId);
			/** 系列 id → 该系列下载到的引用；引用同名但只存在于下过的系列 `.img` 里 */
			const downloaded = new Map<string, Map<string, string>>();
			for (const group of groups) {
				// 按「系列 + 尺寸」分开请求：合并成一个 `subjectIds × sizes` 的请求会下载出没人引用的组合
				const part = await props.scope.downloadImages(group.seriesId, group.subjectIds, [group.size]);
				const bucket = downloaded.get(group.seriesId) ?? new Map<string, string>();
				for (const [key, reference] of mapDownloadResults(part)) {
					bucket.set(key, reference);
				}
				downloaded.set(group.seriesId, bucket);
			}
			const { input, unresolved } = applyImagePicks({
				input: { ...applyInput.value },
				preview: current,
				picks: imagePicks.value,
				current: props.scope.snapshot,
				downloaded,
				seriesIdOf: nodeSeriesId,
			});
			if (unresolved.length) {
				imageFailures.value = unresolved.map(
					(pick) => `条目 ${pick.subjectId ?? '?'} 的 ${pick.size ?? '?'} 尺寸下载失败`,
				);
				return null;
			}
			const total = summarizeSelection(input).total;
			if (!total) {
				return null;
			}
			await props.scope.apply(input);
			return total;
		} catch {
			// 失败保留勾选状态，便于用户调整后重试
			return null;
		} finally {
			status.offApplying();
		}
	}

	function setSeriesField(key: keyof BangumiSeriesSelection, value: boolean) {
		selection.value.series[key] = value;
	}

	/** 资料步骤的字段勾选；`title` 与其余字段存在不同位置 */
	function setSeasonProfileField(index: number, key: BangumiProfileFieldKey, value: boolean) {
		const picked = selection.value.seasons[index];
		if (!picked) {
			return;
		}
		if (key === 'title') {
			picked.title = value;
			return;
		}
		picked.profile[key] = value;
	}

	/**
	 * 某个节点可选的 Bangumi 图。
	 *
	 * 系列主节点看全部条目；季节点只看这一季绑定的条目——同系列其它季的封面
	 * 放进这一季的选择器里，只会让人误选。
	 */
	function imageSubjectsOf(nodeKey: string) {
		const subjects = preview.value?.subjects ?? [];
		if (nodeKey === SERIES_IMAGE_NODE) {
			return subjects;
		}
		const season = preview.value?.seasons.find((item) => item.seasonId === nodeKey);
		const ids = new Set(season?.subjectIds ?? []);
		return subjects.filter((subject) => ids.has(subject.subjectId));
	}

	/** 保存某个节点的图片选择（顺序即最终顺序） */
	function setImagePicks(nodeKey: string, picks: ImagePick[]) {
		imagePicks.value = { ...imagePicks.value, [nodeKey]: picks };
	}

	/** 独立展示开关：勾选提交 `asEntry: true`，取消表示保持原归属 */
	function setSeasonEntry(index: number, value: boolean) {
		const picked = selection.value.seasons[index];
		if (picked) {
			picked.entry = value;
		}
	}

	/** 资料 → 剧集（`PreviewStep` 是第三步） */
	function toEpisodeStep() {
		step.value = 2;
	}

	/** 剧集 → 资料 */
	function toProfileStep() {
		step.value = 1;
	}

	function setSeasonOrder(index: number, value: boolean) {
		const picked = selection.value.seasons[index];
		if (picked) {
			picked.order = value;
		}
	}

	function setEpisodeTitle(index: number, episodeId: string, value: boolean) {
		const picked = selection.value.seasons[index];
		if (picked) {
			picked.episodes[episodeId] = value;
		}
	}

	/** 全选/全不选只作用于有变化的集，「与当前一致」的项始终不参与提交 */
	function setAllEpisodes(index: number, checked: boolean) {
		const picked = selection.value.seasons[index];
		const season = preview.value?.seasons[index];
		if (!picked || !season) {
			return;
		}
		const same = diff.value?.seasons[index];
		for (const episode of season.episodes) {
			if (same?.episodes[episode.episodeId]) {
				continue;
			}
			picked.episodes[episode.episodeId] = checked;
		}
	}

	return {
		status,
		started,
		step,
		busy,
		seasons,
		matchHint,
		alignHint,
		searchPages,
		memberKeywords,
		candidates,
		matchNotes,
		match,
		progressText,
		preview,
		diff,
		selection,
		seriesFields,
		seriesChangedCount,
		seriesImageUrls,
		profileRows,
		summary,
		summaryText,
		imagePicks,
		imageFailures,
		imageSubjectsOf,
		nodeTargetOf,
		setImagePicks,
		mappedCount,
		footer,
		start,
		loadMatch,
		setSubjectIds,
		toMatchStep,
		loadPreview,
		submit,
		setSeriesField,
		setSeasonProfileField,
		setSeasonEntry,
		toEpisodeStep,
		toProfileStep,
		setSeasonOrder,
		setEpisodeTitle,
		setAllEpisodes,
	};
}
