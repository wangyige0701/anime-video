import type {
	BangumiMatchResult,
	BangumiMatchSeason,
	BangumiPreviewResult,
	BangumiSearchPageCache,
	BangumiSearchProgress,
	BangumiSearchProgressEvent,
	BangumiSubjectCache,
} from '@/@types/bangumi-sync';
import type { BangumiCurrentSnapshot, BangumiPreviewDiff, BangumiSelection } from '@/utils/bangumiSync';
import type { ImagePick } from '@/utils/bangumiImagePick';
import { computed, nextTick, reactive, ref, watch } from 'vue';
import { useVueStatusRef } from 'status-ref/vue';
import {
	readBangumiSearchPreferences,
	saveBangumiSearchPreferences,
	type BangumiSearchScope,
} from '@/utils/bangumiSearchPreferences';
import {
	rememberSearchRequests,
	rememberSubjectRequests,
	searchCacheFor,
	subjectCacheFor,
} from '@/utils/bangumiRequestCache';
import { DEFAULT_BANGUMI_SEARCH_PAGES } from '~shared/bangumi-search';
import { getSeriesStatusName } from '~shared/series-status';
import { getSeriesTypeName } from '~shared/series-types';
import { EVENT_NAMES } from '~shared/events';
import type { BangumiApplyInput, BangumiImageDownloadResult, BangumiImageSize } from '@/@types/bangumi-sync';
import { isUndefined } from '@wang-yige/utils';
import { subscribe } from '@/event/bus';
import {
	applyImagePicks,
	collectDownloadGroups,
	splitDownloadGroups,
	countChangedImagePicks,
	imageSubjectsForNode,
	isSeriesImageNode,
	mapDownloadResults,
	prefillImagePicks,
	SERIES_IMAGE_NODE,
	seriesIdOfImageNode,
	seriesImageNode,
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
	previewSeasonHeading,
	selectedMainSeasonId,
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
	match(options: {
		hint?: string;
		searchPages?: number;
		memberKeywords?: string[];
		customKeywords?: string[];
		/** 前端会话缓存里上次取回的搜索页：命中时服务端跳过 Bangumi 请求 */
		searchCache?: BangumiSearchPageCache[];
	}): Promise<BangumiMatchResult>;
	/**
	 * 生成预览。
	 *
	 * `subjectCache` 是前端已取回的条目详情与全部原始剧集：重新对齐 / 重新预览时带回去，
	 * 服务端命中的条目不再请求 Bangumi，只有新增条目才补请求。
	 */
	preview(
		mapping: Array<{ seasonId: string; subjectIds: number[] }>,
		hint?: string,
		subjectCache?: BangumiSubjectCache[],
	): Promise<BangumiPreviewResult>;
	apply(input: BangumiApplyInput): Promise<unknown>;
	/** 批量下载封面：只落文件，引用由随后的 `apply` 一起写入。`seriesId` 是目标目录所属系列（成员季传自己的） */
	downloadImages(
		seriesId: string,
		subjectIds: number[],
		sizes: BangumiImageSize[],
	): Promise<BangumiImageDownloadResult>;
}

/** 对话框传进来的入参：范围对象与当前名字 */
export interface BangumiSyncInput {
	scope: BangumiSyncScope;
	/** 打开时的名字：系列标题（系列级）或季标题（季级），同时作为系列标题输入框的初值 */
	title?: string;
	/** 打开时的主季 id：确认页据此标出「与当前一致」，空串表示还没有主季 */
	mainSeasonId?: string;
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
export interface BangumiProfileSeriesTab {
	seriesId: string;
	title: string;
	/** 是否是主系列：提交时它的字段走 `series`，其余成员走 `memberSeries` */
	isMain: boolean;
	/** 这个系列自己的主季候选（只列它自己的季） */
	mainSeasonOptions: Array<{ id: string; label: string }>;
	/**
	 * 界面选中的主季：用户选的还在候选里就用它；否则保持该系列当前值，
	 * 只有「新系列、还没有主季」时才落到第一季
	 */
	mainSeasonId: string;
	/** 这个系列当前的主季：用来判断「与当前一致 / 将切换 / 将设为主季」 */
	mainSeasonInitial: string;
	/** 系列标题输入框的值（未 trim）；空串表示不修改 */
	seriesTitle: string;
	/** 打开对话框时这个系列的标题：判断「将替换 / 保持当前值」 */
	seriesTitleInitial: string;
	/** 「用条目名」候选：本次预览里属于**这个系列**的季条目标题 */
	seriesTitleSuggestions: string[];
	/** 该系列主节点在图片选择里的节点键：主系列是 `series`，成员是 `series:<id>` */
	imageNode: string;
	/** 这个系列主节点已选图片的缩略图（顺序即最终顺序） */
	seriesImageUrls: string[];
	rows: BangumiSeasonProfileRow[];
}

export interface BangumiSeasonProfileRow {
	seasonId: string;
	/** 所属系列 id：确认页按系列分 tab、图片落各自 `.img` 都靠它 */
	seriesId: string;
	/** 所属系列当前标题（tab 与卡片来源标签） */
	seriesTitle: string;
	/** 在 `profileRows` 里的下标：tab 过滤后事件仍要回写到原始行 */
	index: number;
	/** 当前季标题；空时回退到目录名或序号 */
	title: string;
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
	return { seasons: [] };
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
	/**
	 * 检索偏好的存储范围：系列页与季页各一行。
	 *
	 * `key` 已经是「系列 id / 季 id」，与进度事件同源，不再按「季归属系列」去共享：
	 * 在季页改页数不该顺手改掉系列页的习惯。
	 */
	const searchScope: BangumiSearchScope = { kind: props.scope.kind, id: props.scope.key };
	/**
	 * `matching` / `previewing` / `applying` 是三步请求的在途标记；
	 * `started` 是「已手动开始」：打开面板只是说明，检索要用户再确认一次。
	 */
	const status = useVueStatusRef('matching', 'previewing', 'applying', 'started');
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
	 * 额外纳入搜索的候选标题（合并成员 / 本地季标题，多选）。
	 *
	 * 只对系列级有效：季级检索接口没有这个参数，存储层读到也会归一成空数组。
	 * 默认空：名字多数时候与主系列重复，多搜一个就是多一份请求与候选 token。
	 * 但续作换名、OVA 是独立条目时不搜就搜不到，所以只能逐个勾选。
	 */
	const memberKeywords = ref<string[]>([]);
	/**
	 * 用户自己输入的关键词（可多个）。
	 *
	 * 与勾选候选标题互补：正片与剧场版标题完全不一致时，勾哪个季标题都没用，
	 * 只能手输剧场版的名字；每个关键词都会独立检索一轮后再合并候选池。
	 */
	const customKeywords = ref<string[]>([]);
	/** 本地偏好是异步读的：读到之前不写回，否则默认值会把上次保存的条件冲掉 */
	let preferencesReady = false;
	/** 读取完成前用户已经改过输入：以用户输入为准，不用本地值覆盖 */
	let preferencesTouched = false;
	/** 正在把本地值灌进 ref：这一轮 watch 不是用户编辑 */
	let applyingPreferences = false;

	function persistSearchPreferences() {
		void saveBangumiSearchPreferences(searchScope, {
			searchPages: searchPages.value,
			memberKeywords: memberKeywords.value,
			customKeywords: customKeywords.value,
			matchHint: matchHint.value,
			alignHint: alignHint.value,
		});
	}

	// 用户编辑检索条件就保存，下一次打开同一范围的对话框直接恢复；不参与服务端设置。
	// 两份补充说明都存：第 3 步的对齐说明只留在内存时，第二次进入就丢了。
	watch([searchPages, memberKeywords, customKeywords, matchHint, alignHint], () => {
		if (applyingPreferences) {
			return;
		}
		preferencesTouched = true;
		if (!preferencesReady) {
			return;
		}
		persistSearchPreferences();
	});

	// IndexedDB 只能异步读：先给默认值，读到后再回填。回填引起的那一轮 watch
	// 用 `applyingPreferences` 挡掉，避免刚读出来的值又被当成用户编辑写回去。
	void readBangumiSearchPreferences(searchScope).then((saved) => {
		if (!preferencesTouched) {
			applyingPreferences = true;
			matchHint.value = saved.matchHint;
			alignHint.value = saved.alignHint;
			searchPages.value = saved.searchPages;
			memberKeywords.value = saved.memberKeywords;
			customKeywords.value = saved.customKeywords;
			void nextTick(() => {
				applyingPreferences = false;
			});
		}
		preferencesReady = true;
		// 读取期间用户已经改过：那时不能保存（会覆盖读到的值），现在补一次
		if (preferencesTouched) {
			persistSearchPreferences();
		}
	});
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
	/**
	 * 每个系列的标题输入值：key = seriesId，没写过时用该系列当前标题。
	 *
	 * 合并组里每个系列都有一份独立的库文件与标题，只留一个输入框只能改主系列；
	 * 成员系列在取消合并后就没有自己的名字可展示。留空表示**不修改**（清空要回默认值，
	 * 走详情页标题框），所以提交前要判「非空且与初值不同」。
	 */
	const seriesTitles = reactive<Record<string, string>>({});
	/**
	 * 每个系列自己选的主季：key = seriesId。
	 *
	 * 合并组里主系列与成员各有自己的一份页头资料（简介/日期/类型/状态由各自的主季投影），
	 * 主季必须**分开选**：共用一个值只能让主系列显示正常，成员同步完单独打开时页头仍是空的。
	 * 初值取该系列当前的主季（预览里带回来），没选过时由界面落到它的第一季。
	 */
	const mainSeasonPicks = reactive<Record<string, string>>({});

	/** 任何一步请求进行中都算忙碌：此时关闭对话框会让请求结果无处落地 */
	const busy = computed(() => status.matching || status.previewing || status.applying);
	const candidates = computed(() => match.value?.candidates ?? []);
	const mappedCount = computed(() => seasons.value.filter((season) => season.subjectIds.length).length);
	/** 进度文案：字符串拼装在纯函数里，组件只负责渲染 */
	const progressText = computed(() => describeSearchProgress(progress.value));
	/** 某系列在本次预览里的季（顺序即展示顺序） */
	function previewSeasonsOf(seriesId: string) {
		return (preview.value?.seasons ?? []).filter((season) => season.seriesId === seriesId);
	}

	/**
	 * 某系列的主季候选：只列它自己的季。
	 *
	 * 不列整个合并组——主季决定的是**这个系列**的页头资料，拿别的系列的季当主季，
	 * 投影出来的是另一部作品的简介，主系列与成员都会错位。
	 */
	function mainSeasonOptionsOf(seriesId: string) {
		return previewSeasonsOf(seriesId).map((season) => ({
			id: season.seasonId,
			label: season.title.trim() || season.path,
		}));
	}

	/** 该系列当前的主季：主系列落后备用打开对话框时传入的值，其余系列只认预览带回的值 */
	function mainSeasonInitialOf(seriesId: string) {
		const fromPreview = previewSeasonsOf(seriesId)[0]?.seriesMainSeasonId ?? '';
		if (fromPreview) {
			return fromPreview;
		}
		return seriesId === props.scope.seriesId ? (props.mainSeasonId ?? '') : '';
	}

	/**
	 * 界面上真正生效的主季。
	 *
	 * 用户选的还在候选里就用它；否则保持当前值，包括指向本次候选之外的历史季。
	 * 直接落到第一季会把已有选择悄悄改掉，用户只是打开看了一眼同步面板。
	 * 两者都没有时（新系列）才落到第一季，唯一季因此等价于「同步完就用它」。
	 */
	function selectedMainSeasonOf(seriesId: string) {
		return selectedMainSeasonId(
			mainSeasonOptionsOf(seriesId).map((option) => option.id),
			mainSeasonPicks[seriesId] ?? '',
			mainSeasonInitialOf(seriesId),
		);
	}

	/** 本次预览涉及的全部系列 id（主系列在前，其余按出现顺序） */
	const previewSeriesIds = computed(() => [
		...new Set((preview.value?.seasons ?? []).map((season) => season.seriesId)),
	]);

	/** 该系列当前的标题：主系列用打开对话框时的值，成员用快照里带回来的 */
	function seriesTitleInitialOf(seriesId: string) {
		if (seriesId === props.scope.seriesId) {
			return (props.title ?? '').trim();
		}
		const member = props.scope.snapshot.members?.find((item) => item.seriesId === seriesId);
		return (member?.title ?? '').trim();
	}

	/** 输入框里的原始值：没动过就是该系列的当前标题 */
	function seriesTitleOf(seriesId: string) {
		const edited = seriesTitles[seriesId];
		return isUndefined(edited) ? seriesTitleInitialOf(seriesId) : edited;
	}

	/** 「用条目名」候选：只用**这个系列**自己的季条目标题，别的系列的条目名填进来没有意义 */
	function seriesTitleSuggestionsOf(seriesId: string) {
		const current = seriesTitleOf(seriesId).trim();
		const titles = previewSeasonsOf(seriesId)
			.map((season) => season.profile.title.trim())
			.filter((title) => title && title !== current);
		return [...new Set(titles)];
	}

	const applyInput = computed(() => {
		if (!preview.value) {
			return {};
		}
		const input = buildApplyInput(preview.value, selection.value);
		// 系列自身的字段：标题与主季写主系列，成员系列的写 memberSeries。
		// 都只在系列级、且真的改过时才提交
		const seriesInput: { title?: string; mainSeasonId?: string } = {};
		const memberSeries: Array<{ seriesId: string; title?: string; mainSeasonId?: string }> = [];
		if (props.scope.kind === 'series') {
			const mainId = props.scope.seriesId;
			const title = seriesTitleOf(mainId).trim();
			if (title && title !== seriesTitleInitialOf(mainId)) {
				seriesInput.title = title;
			}
			// 唯一季会被默认选中，所以「打开时没有主季」的系列提交后就有了
			const picked = selectedMainSeasonOf(mainId);
			if (picked && picked !== mainSeasonInitialOf(mainId)) {
				seriesInput.mainSeasonId = picked;
			}
			// 成员系列各自的主季与标题：只提交真改过的，避免每次同步都把别人的库文件重写一遍
			for (const seriesId of previewSeriesIds.value) {
				if (seriesId === mainId) {
					continue;
				}
				const item: { seriesId: string; title?: string; mainSeasonId?: string } = { seriesId };
				const memberTitle = seriesTitleOf(seriesId).trim();
				if (memberTitle && memberTitle !== seriesTitleInitialOf(seriesId)) {
					item.title = memberTitle;
				}
				const memberMain = selectedMainSeasonOf(seriesId);
				if (memberMain && memberMain !== mainSeasonInitialOf(seriesId)) {
					item.mainSeasonId = memberMain;
				}
				if (item.title || item.mainSeasonId) {
					memberSeries.push(item);
				}
			}
		}
		if (!seriesInput.title && !seriesInput.mainSeasonId && !memberSeries.length) {
			return input;
		}
		return {
			...input,
			series: { ...input.series, ...seriesInput },
			...(memberSeries.length ? { memberSeries } : {}),
		};
	});

	/**
	 * 「用条目名」的候选在 tab 里按系列给（见 `profileTabs`）：条目标题归各自的系列，
	 * 主系列的候选里塞进成员系列的条目名只会让人误点。
	 */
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
			started: status.started,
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
				title: previewSeasonHeading(season, index),
				alignment: describeAlignment(season.alignment),
				fields,
				entrySame: !!same?.entry,
				entryChecked: !!picked?.entry,
				seriesId: season.seriesId,
				seriesTitle: season.seriesTitle,
				index,
				imageUrls: (imagePicks.value[season.seasonId] ?? []).map((pick) => pick.url),
				warnings: season.warnings,
			};
		});
	});

	/**
	 * 按系列分组的确认页数据。
	 *
	 * 合并组里「系列 A 的季」与「系列 B 的季」写的是两份独立的库文件与 `.img`，
	 * 平铺在一屏里既分不清归属，也容易把 A 的季资料当成 B 的改。按 `seriesId` 分组后
	 * 由界面用子 tab 隔离。每个 tab 的「系列资料」都是它**自己**的：标题、封面与主季
	 * 各自独立，取消合并后成员也是完整的一个系列。
	 */
	const profileTabs = computed<BangumiProfileSeriesTab[]>(() => {
		const tabs = new Map<string, BangumiProfileSeriesTab>();
		for (const row of profileRows.value) {
			let tab = tabs.get(row.seriesId);
			if (!tab) {
				const imageNode = seriesImageNode(row.seriesId, props.scope.seriesId);
				tab = {
					seriesId: row.seriesId,
					title: row.seriesTitle || '未命名系列',
					isMain: row.seriesId === props.scope.seriesId,
					mainSeasonOptions: mainSeasonOptionsOf(row.seriesId),
					mainSeasonId: selectedMainSeasonOf(row.seriesId),
					mainSeasonInitial: mainSeasonInitialOf(row.seriesId),
					seriesTitle: seriesTitleOf(row.seriesId),
					seriesTitleInitial: seriesTitleInitialOf(row.seriesId),
					seriesTitleSuggestions: seriesTitleSuggestionsOf(row.seriesId),
					imageNode,
					seriesImageUrls: (imagePicks.value[imageNode] ?? []).map((pick) => pick.url),
					rows: [],
				};
				tabs.set(row.seriesId, tab);
			}
			tab.rows.push(row);
		}
		return [...tabs.values()];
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
		if (status.started) {
			return;
		}
		status.onStarted();
		await loadMatch();
	}

	/** 退订进度事件并清空状态：请求结束（成功或失败）都不该再显示「正在查第几页」 */
	function stopProgressWatcher() {
		unsubscribeProgress?.();
		unsubscribeProgress = void 0;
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
			// 重新匹配（例如只改了补充说明）时带上前端已有的成功搜索页：同关键词同页命中就不再请求 Bangumi
			const keywords = [props.title ?? '', ...memberKeywords.value, ...customKeywords.value];
			const result = await props.scope.match({
				hint: compactHint(matchHint.value),
				searchPages: searchPages.value,
				memberKeywords: memberKeywords.value,
				customKeywords: customKeywords.value,
				searchCache: searchCacheFor(keywords, searchPages.value),
			});
			match.value = result;
			rememberSearchRequests(result.searchRequests);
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
			// 对齐说明优先用本步骤的 `alignHint`；没单独填写时沿用匹配步骤的 `matchHint`，
			// 用户只在前一处写过说明（例如「这两部是 OVA，不要取集号」）也能影响对齐。
			// 服务端预览每季都会交给模型分析文件与官方集的对应关系，说明一并随请求发出。
			const hint = compactHint(alignHint.value) ?? compactHint(matchHint.value);
			// 把此前预览已取回的条目详情与原始剧集带回：重新对齐只重走模型分析，
			// 只有回到第一步新增的条目不在缓存里，才由服务端请求 Bangumi
			const subjectCache = subjectCacheFor(mapping.flatMap((item) => item.subjectIds));
			const result = await props.scope.preview(mapping, hint, subjectCache);
			rememberSubjectRequests(result.subjectRequests);
			const next = diffPreview(result, props.scope.snapshot);
			diff.value = next;
			preview.value = result;
			selection.value = createSelection(result, next);
			// 图片用「当前图集」预填：留空 + 覆盖语义 = 用户只想补一张封面时，
			// 提交会把原有图集整个替换掉。已有选择不动，那是用户改过的。
			// 系列级还要给**每个**系列补一个主节点（主系列 + 各成员），成员封面写自己的 `.img`
			const seriesNodes =
				props.scope.kind === 'series'
					? [...new Set(result.seasons.map((season) => season.seriesId))].map((seriesId) =>
							seriesImageNode(seriesId, props.scope.seriesId),
						)
					: [];
			imagePicks.value = prefillImagePicks(
				[...seriesNodes, ...result.seasons.map((season) => season.seasonId)],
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
	 * 每个系列的主节点用它**自己**的系列与目录；季节点用它自己的系列——合并组的成员季
	 * 有自己的目录与 `.img`，季图集引用相对自己那个目录。统一下到主系列时，成员的引用在
	 * 它自己的 `.img` 里不存在，服务端 apply 会整次拒绝（「有图片引用不存在或不在该系列的
	 * .img 内」）。预览里带 `seriesId` / `seriesPath` 就是为此；旧数据缺字段时回落主系列。
	 */
	function nodeTargetOf(nodeKey: string): { seriesId: string; seriesPath: string } {
		const fallback = { seriesId: props.scope.seriesId, seriesPath: props.scope.seriesPath };
		if (nodeKey === SERIES_IMAGE_NODE) {
			return fallback;
		}
		// 成员系列的主节点：目录问它自己的季（预览里每个季都带所属系列的绝对路径）
		const memberId = seriesIdOfImageNode(nodeKey);
		if (memberId) {
			return { seriesId: memberId, seriesPath: previewSeasonsOf(memberId)[0]?.seriesPath || fallback.seriesPath };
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
			const groups = splitDownloadGroups(collectDownloadGroups(imagePicks.value, nodeSeriesId));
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

	function imageSubjectsOf(nodeKey: string) {
		return imageSubjectsForNode(preview.value, nodeKey, props.scope.seriesId);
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

	/** 某个系列的标题输入变化：按系列记，切 tab 后各自的草稿还在 */
	function setSeriesTitle(seriesId: string, value: string) {
		seriesTitles[seriesId] = value;
	}

	function setMainSeason(seriesId: string, value: string) {
		mainSeasonPicks[seriesId] = value;
	}

	return {
		status,
		step,
		busy,
		seasons,
		matchHint,
		alignHint,
		searchPages,
		memberKeywords,
		customKeywords,
		candidates,
		matchNotes,
		match,
		progressText,
		preview,
		diff,
		selection,
		setSeriesTitle,
		setMainSeason,
		profileRows,
		profileTabs,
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
		setSeasonProfileField,
		setSeasonEntry,
		toEpisodeStep,
		toProfileStep,
		setSeasonOrder,
		setEpisodeTitle,
		setAllEpisodes,
	};
}
