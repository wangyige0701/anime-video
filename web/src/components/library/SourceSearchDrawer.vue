<template>
	<div class="source-search">
		<div class="search-bar">
			<el-input
				v-model="keyword"
				class="el-input--panel"
				placeholder="关键词，默认用季标题"
				clearable
				@keyup.enter="search"
			/>
			<el-button type="primary" :loading="status.loading" @click="search">搜索</el-button>
		</div>

		<!-- 本季的下载任务：只在有任务时出现，避免空面板占位 -->
		<section v-if="tasks.length" class="tasks">
			<header class="tasks-head">
				<span class="tasks-title">本季下载</span>
				<el-button link size="small" :loading="status.refreshing" @click="refreshTasks">刷新进度</el-button>
			</header>
			<ul class="task-list">
				<li v-for="task in tasks" :key="task.taskId" class="task" :class="`task--${task.state}`">
					<div class="task-main">
						<span class="task-title" :title="task.title">{{ task.title || '（未命名资源）' }}</span>
						<span class="task-state">{{ stateText(task) }}</span>
					</div>
					<div class="task-bar">
						<i :style="{ width: `${Math.round(task.progress * 100)}%` }"></i>
					</div>
					<div class="task-actions">
						<el-button
							v-if="task.state === 'completed'"
							link
							size="small"
							:loading="busyTask === task.taskId"
							@click="placeTask(task)"
						>
							入库
						</el-button>
						<el-button
							v-if="task.state === 'error'"
							link
							size="small"
							:disabled="task.retryCount >= 1 || busyTask === task.taskId"
							@click="retryTask(task)"
						>
							重试
						</el-button>
						<el-button link size="small" :disabled="busyTask === task.taskId" @click="cancelTask(task)">
							{{ task.state === 'done' ? '移除记录' : '取消' }}
						</el-button>
					</div>
				</li>
			</ul>
		</section>

		<p class="hint">
			目标季：{{ props.seasonTitle
			}}<template v-if="props.replaceEpisodeTitle"> ，第 {{ props.replaceEpisodeTitle }} 集换成新片源</template
			><template v-if="slotTargetText">，补到{{ slotTargetText }}</template
			>。
		</p>
		<!--
			数据源写在正文里，不只写在标题上：换了镜像或代理之后，用户要能分辨这批条目到底是谁给的、
			覆盖范围有多大（只有关键词命中，还是已经把整部番剧的字幕组都并进来了）。
		-->
		<p class="hint">
			<span class="source-tag">数据源</span>
			蜜柑 · {{ host }}<span v-if="scopeHint">，{{ scopeHint }}</span>
		</p>
		<p v-if="lastSourceText" class="hint last-source">上次来源：{{ lastSourceText }}</p>
		<!--
			迅雷这类外部客户端不归服务端管：下载完成不会出现在「本季下载」里，
			文件只会以「多出一集」的形式出现。后续动作要写在这里，否则用户只能干看着。
		-->
		<p v-if="props.replaceEpisodeId" class="hint follow-up">{{ followUpText }}</p>

		<p v-if="error" class="error">{{ error }}</p>

		<!--
			字幕组 tab。
			默认选中「上次用过的组」，但它只是**排在最前并被选中**，不是过滤器：
			其它组一样能点开，谁也不藏（用户要的是「记得我追哪个组」，不是「只看那个组」）。
		-->
		<div v-if="searchGroups.length" class="group-tabs" role="tablist" aria-label="字幕组">
			<button
				v-for="group in searchGroups"
				:key="group.key"
				type="button"
				role="tab"
				class="group-tab"
				:class="{ 'is-active': group.key === activeKey }"
				:aria-selected="group.key === activeKey"
				:title="group.name"
				@click="selectGroup(group.key)"
			>
				<span class="tab-name">{{ group.name }}</span>
				<span class="tab-count">{{ group.items.length }}</span>
				<span v-if="group.key === rememberedKey" class="tab-remembered">上次</span>
			</button>
		</div>

		<!--
			结果列表统一用 `el-scrollbar`：原生滚动条在 Windows 上是带箭头的灰轨道，
			与深色抽屉完全不搭（项目里只有 `el-scrollbar` 一套滚动条主题）。
			这里是「占满剩余高度」的滚动区，所以不给 `max-height`，靠 flex 拿高度。
		-->
		<el-scrollbar ref="resultRef" v-loading="status.loading" class="result">
			<div class="result-body">
				<ul v-if="activeGroup" class="items">
					<li v-for="item in activeGroup.items" :key="item.hash" class="item">
						<div class="item-main">
							<span class="episode">{{ formatEpisodeLabel(item) }}</span>
							<span class="title" :title="item.title">{{ item.title }}</span>
						</div>
						<div class="item-meta">
							<span v-if="item.sizeBytes">约 {{ formatSourceSize(item.sizeBytes) }}</span>
							<span v-if="item.publishedAt">{{ formatSourceTime(item.publishedAt) }}</span>
						</div>
						<div class="item-actions">
							<el-button
								size="small"
								:loading="busyHash === item.hash && busyAction === 'copy'"
								:disabled="busyHash !== '' && busyHash !== item.hash"
								@click="copyMagnet(item)"
							>
								复制磁力
							</el-button>
							<el-button
								size="small"
								:loading="busyHash === item.hash && busyAction === 'open'"
								:disabled="busyHash !== '' && busyHash !== item.hash"
								@click="openMagnet(item)"
							>
								迅雷下载
							</el-button>
							<el-button
								v-if="status.engineConfigured"
								size="small"
								type="primary"
								:loading="busyHash === item.hash && busyAction === 'download'"
								:disabled="busyHash !== '' && busyHash !== item.hash"
								@click="sendToDownloader(item)"
							>
								交给下载器
							</el-button>
						</div>
					</li>
				</ul>

				<el-empty
					v-if="status.searched && !status.loading && !items.length"
					description="没有搜到资源，换个关键词试试"
				/>
			</div>
		</el-scrollbar>

		<footer class="actions">
			<span class="foot-hint">进度不会自动更新，下载完成后点「刷新进度」</span>
			<el-button @click="props.dialog.cancel()">关闭</el-button>
		</footer>
	</div>
</template>

<script setup lang="ts">
import type { DownloadTaskView, DownloadProgressEvent } from '@/api/download';
import type { SourceItem, SourceResolved } from '@/api/source';
import { resolveSource, searchSeasonSource } from '@/api/source';
import {
	cancelDownload,
	completeDownload,
	createDownload,
	getDownloads,
	placeDownload,
	refreshDownloads,
	subscribeDownloadProgress,
} from '@/api/download';
import type { DialogManager } from '@/utils/dialog';
import { copyText } from '@/utils/clipboard';
import { getApiErrorMessage } from '@/utils/apiError';
import {
	formatEpisodeLabel,
	formatSourceSize,
	formatSourceTime,
	groupSourceItems,
	orderGroupsByPreferred,
} from '@/utils/sourceList';
import {
	readLastSource,
	reconcileLastSource,
	rememberableGroup,
	writeLastSource,
	type LastSourceRecord,
} from '@/utils/lastSource';

const props = defineProps<{
	dialog: DialogManager<void>;
	seasonId: string;
	seasonTitle: string;
	/** 字幕组记录按系列存：同一部动画的不同季通常追同一个组 */
	seriesId: string;
	/** 有值时任务走「换源」而不是「新增一集」 */
	replaceEpisodeId?: string;
	replaceEpisodeTitle?: string;
	/** 绑定空集占位：交给下载器时带上，落位的文件名由占位生成 */
	slotId?: string;
	slotTitle?: string;
	/** 入库成功后通知详情页刷新（换源还会带上 id 映射） */
	onTaskPlaced?: (task: DownloadTaskView) => void;
}>();

/**
 * 外部下载器（迅雷）换源后的后续动作。
 *
 * 模板里折行会在折行处折出一个空格（「更多 →」前面多一个），文案在常量里拼好。
 */
const followUpText =
	'用迅雷等外部客户端下载不会进「本季下载」：下完后把文件放进这一季目录，刷新详情页，' +
	'再在该集「更多 → 用本季已有文件换源」里选中它，即可把它换成这一集的片源。';

const keyword = ref(props.seasonTitle);
const status = useVueStatusRef('loading', 'searched', 'engineConfigured', 'refreshing');
const error = ref('');
const items = ref<SourceItem[]>([]);
const busyHash = ref('');
const busyAction = ref<'copy' | 'open' | 'download' | ''>('');
const lastSource = ref<LastSourceRecord | null>(null);

const tasks = ref<DownloadTaskView[]>([]);
const busyTask = ref('');

/** 站点字幕组列表（含 id）：分组按名字排，校正「上次来源」需要 id 与名字 */
const siteGroups = ref<Array<{ id: string; name: string }>>([]);
/** 站点字幕组列表的顺序（服务端从番剧页读来）；取不到时为空，分组退回按条目数排 */
const groupOrder = computed(() => siteGroups.value.map((group) => group.name));
const groups = computed(() => groupSourceItems(items.value, groupOrder.value));
/** 绑占位时写明补到哪一集：用户点的是「第 5 集」的添加，落位后必须还是第 5 集 */
const slotTargetText = computed(() => (props.slotTitle ? `「${props.slotTitle}」` : ''));
const lastSourceText = computed(() => {
	const record = lastSource.value;
	if (!record) {
		return '';
	}
	return record.groupName || (record.subgroupId ? `#${record.subgroupId}` : '');
});

/** 上次用过的字幕组名：它只决定「排最前 + 默认选中」，不是过滤条件 */
const rememberedKey = computed(() => lastSource.value?.groupName?.trim() ?? '');
/** 组顺序：记忆里的组最前，其余按条目数降序 */
const searchGroups = computed(() => orderGroupsByPreferred(groups.value, rememberedKey.value));

const activeKey = ref('');
const activeGroup = computed(
	() => searchGroups.value.find((group) => group.key === activeKey.value) ?? searchGroups.value[0],
);

/** 用户手动点过 tab 之后，就不再让「上次来源」把选中项拉回去 */
let pickedByUser = false;

const resultRef = useTemplateRef('resultRef');

/**
 * 选中项跟随结果集。
 *
 * 重搜之后组会变：选中的组还在就留着（用户正看这个组），不在了就回到第一个——
 * 那个位置永远是「上次用过的组」（如果它这次有资源）。
 */
watch(
	searchGroups,
	(list) => {
		if (!list.length) {
			activeKey.value = '';
			return;
		}
		if (!list.some((group) => group.key === activeKey.value)) {
			activeKey.value = list[0]!.key;
		}
	},
	{ immediate: true },
);

/** 切 tab：列表回到顶部，否则看到的是上一组滚到一半的位置 */
function selectGroup(key: string) {
	pickedByUser = true;
	activeKey.value = key;
	resultRef.value?.setScrollTop(0);
}

/** 数据源与覆盖范围：标题说「从蜜柑获取」，正文说清是哪个域名、有没有把整部番剧并进来 */
const host = ref('mikanime.tv');
const scopes = ref<Array<'keyword' | 'bangumi'>>([]);
const scopeHint = computed(() => {
	if (!status.searched || !items.value.length) {
		return '';
	}
	if (scopes.value.includes('bangumi')) {
		return `已按番剧补全，${groups.value.length} 个字幕组 / ${items.value.length} 条`;
	}
	return '仅关键词命中，站点单次最多 100 条，换个关键词才能看到更多';
});

let unsubscribeProgress: (() => void) | null = null;
/** 已经通知过详情页的任务：SSE 帧与手动入库都会触发，重复通知等于重复刷新整个详情页 */
const notifiedPlaced = new Set<string>();

onMounted(() => {
	// 打开就按季标题搜一次：多数场景是「给这一季找刚更新的那集」，不该再点一次搜索
	void search();
	void loadLastSource();
	void loadTasks();
	unsubscribeProgress = subscribeDownloadProgress(mergeTask);
});

onBeforeUnmount(() => {
	unsubscribeProgress?.();
	unsubscribeProgress = null;
});

async function loadLastSource() {
	lastSource.value = await readLastSource(props.seriesId).catch(() => null);
	await reconcileRememberedSource();
	// 首屏搜索可能先回来、选中了第一个组；记忆到得晚一点时把它让回默认选中（用户没手动点过才让）
	preferRememberedGroup();
}

/** 用户没手动点过 tab 时，把默认选中让给「上次来源」对应的组（若本次结果里有它） */
function preferRememberedGroup() {
	if (pickedByUser) {
		return;
	}
	const key = rememberedKey.value;
	if (key && searchGroups.value.some((group) => group.key === key)) {
		activeKey.value = key;
	}
}

/**
 * 用本次搜索结果校正「上次来源」。
 *
 * 上次可能是在番剧页抓取失败、只能按标题前缀分组的那次点击里写下的发布者前缀
 * （`黒ネズミたち`）；这次拿到站点组映射后，如果不主动改记录，提示会一直停在旧错名字上。
 * 校正成功后写回本机，并让 tab 选中跟着切到正确的站点组。
 */
async function reconcileRememberedSource() {
	const record = lastSource.value;
	const correction = reconcileLastSource(record, items.value, siteGroups.value);
	if (!record || !correction) {
		return;
	}
	await writeLastSource(props.seriesId, { ...record, ...correction }).catch(() => void 0);
	lastSource.value = { ...record, ...correction, updatedAt: Date.now() };
}

/** 拉任务时顺带拿到「下载器是否可用」，省掉一次设置请求 */
async function loadTasks() {
	try {
		const result = await getDownloads();
		if (result.engine.configured) {
			status.onEngineConfigured();
		} else {
			status.offEngineConfigured();
		}
		tasks.value = result.tasks.filter((task) => task.seasonId === props.seasonId);
	} catch {
		// 任务列表拿不到不该挡住搜索：把引擎当成未配置，用户仍能复制磁力
		status.offEngineConfigured();
	}
}

/** SSE 增量合并：`removed` 是取消后的删除帧，其余按 taskId 覆盖 */
function mergeTask(event: DownloadProgressEvent) {
	if (!event.taskId) {
		return;
	}
	const next = tasks.value.filter((task) => task.taskId !== event.taskId);
	if (event.state === 'removed') {
		tasks.value = next;
		return;
	}
	const merged = {
		...(tasks.value.find((task) => task.taskId === event.taskId) ?? {}),
		...event,
	} as DownloadTaskView;
	// 别的季的任务不进这个列表
	if (merged.seasonId && merged.seasonId !== props.seasonId) {
		tasks.value = next;
		return;
	}
	if (merged.state === 'done' && merged.placedEpisodeId) {
		notifyPlaced(merged);
	}
	tasks.value = [...next, merged].sort((a, b) => b.createdAt - a.createdAt);
}

/** 入库成功后通知详情页一次（重取系列；换源还带 id 映射） */
function notifyPlaced(task: DownloadTaskView) {
	if (notifiedPlaced.has(task.taskId)) {
		return;
	}
	notifiedPlaced.add(task.taskId);
	props.onTaskPlaced?.(task);
}

const STATE_TEXT: Record<string, string> = {
	created: '等待下载器开始',
	downloading: '下载中',
	completed: '下载完成，待入库',
	placed: '已入库',
	done: '已入库',
	error: '失败',
};

function stateText(task: DownloadTaskView) {
	if (task.state === 'downloading' || task.state === 'created') {
		return `${STATE_TEXT[task.state]} ${Math.round(task.progress * 100)}%`;
	}
	if (task.message) {
		return `${STATE_TEXT[task.state] ?? task.state}：${task.message}`;
	}
	return STATE_TEXT[task.state] ?? task.state;
}

async function search() {
	if (status.loading) {
		return;
	}
	status.onLoading();
	error.value = '';
	try {
		const result = await searchSeasonSource(props.seasonId, keyword.value.trim() || void 0);
		items.value = result.items;
		siteGroups.value = result.groups ?? [];
		host.value = result.host || 'mikanime.tv';
		scopes.value = result.scopes ?? [];
		status.onSearched();
		await reconcileRememberedSource();
		preferRememberedGroup();
	} catch (caught) {
		items.value = [];
		siteGroups.value = [];
		error.value = describeError(caught, '搜索失败，请稍后重试');
	} finally {
		status.offLoading();
	}
}

async function copyMagnet(item: SourceItem) {
	const resolved = await resolveItem(item, 'copy');
	if (!resolved) {
		return;
	}
	try {
		await copyText(resolved.magnet);
		ElMessage.success(resolved.source === 'page' ? '磁力已复制' : '磁力已复制（未取到 tracker，可能影响速度）');
	} catch (caught) {
		ElMessage.warning(describeError(caught, '请手动复制磁力链接'));
	}
}

async function openMagnet(item: SourceItem) {
	const resolved = await resolveItem(item, 'open');
	if (!resolved) {
		return;
	}
	if (resolved.source === 'hash') {
		ElMessage.warning('未取到 tracker 列表，可能影响下载速度');
	}
	// 外部客户端不回报进度：直接告诉用户下一步，别让人以为应用会自己接管
	ElMessage.info(
		props.replaceEpisodeId
			? '已交给系统客户端。下完把文件放进这一季，再用该集「更多 → 用本季已有文件换源」选中它'
			: '已交给系统客户端。下完把文件放进这一季目录，刷新详情页即可看到',
	);
	// 交给系统协议处理器：服务端不 spawn 迅雷，前端也不假定装了哪个客户端
	const anchor = document.createElement('a');
	anchor.href = resolved.magnet;
	anchor.rel = 'noopener';
	anchor.click();
}

/**
 * 交给下载器。
 *
 * 磁力要先解析（列表不含 tracker），再连同目标季/集一起提交。服务端不接受写盘路径，
 * 目标一律由 `seasonId` / `episodeId` 反查，所以这里只要把 id 传对。
 */
async function sendToDownloader(item: SourceItem) {
	const resolved = await resolveItem(item, 'download');
	if (!resolved) {
		return;
	}
	try {
		await createDownload({
			kind: props.replaceEpisodeId ? 'replace' : 'ingest',
			seasonId: props.seasonId,
			...(props.replaceEpisodeId ? { episodeId: props.replaceEpisodeId } : {}),
			magnet: resolved.magnet,
			title: item.title,
		});
		ElMessage.success('已交给下载器，下完后点「刷新进度」入库');
		await loadTasks();
	} catch (caught) {
		ElMessage.warning(describeError(caught, '提交下载任务失败'));
	}
}

/**
 * 解析磁力并记录字幕组。
 *
 * 同一条资源在 10 分钟内重复点不会重复抓页（服务端缓存）。
 * 「上次来源」写的是**站点的字幕组**（番剧页锚点 id + 显示名），不是条目页的
 * `PublishGroup`：后者是发布组，与站点字幕组列表不是一套（实测站点「Kirara Fantasia」
 * 组下全是 `[黒ネズミたち]` 的条目）。站点组名拿不到时才退回标题前缀。
 */
async function resolveItem(item: SourceItem, action: 'copy' | 'open' | 'download') {
	if (busyHash.value) {
		return null;
	}
	busyHash.value = item.hash;
	busyAction.value = action;
	try {
		const resolved: SourceResolved = await resolveSource(item.hash);
		await rememberSource(resolved, item);
		return resolved;
	} catch (caught) {
		ElMessage.warning(describeError(caught, '解析磁力失败，请稍后重试'));
		return null;
	} finally {
		busyHash.value = '';
		busyAction.value = '';
	}
}

async function rememberSource(resolved: SourceResolved, item: SourceItem) {
	// 优先记站点的字幕组（番剧页锚点 id + 显示名）：它才是用户在站点上看到的那个组，
	// 发布者写在标题里的前缀可能已经改名（`[黒ネズミたち]` 在站点上叫「Kirara Fantasia」）。
	// 站点组列表可用却不属于任何组时宁可不记，也不把发布者前缀写成站点组名。
	const group = rememberableGroup(item, resolved.publishGroup?.name, groupOrder.value.length > 0);
	if (!group) {
		return;
	}
	await writeLastSource(props.seriesId, { ...group, providerId: 'mikan', baseUrl: '' }).catch(() => void 0);
	await loadLastSource();
}

/**
 * 刷新进度。
 *
 * 服务端没有后台轮询，这里是**唯一**让数字动起来的动作；下完的任务会在这一轮里顺手入库，
 * 所以刷完要重拉列表，再看看有没有失败原因要提示。
 */
async function refreshTasks() {
	if (status.refreshing) {
		return;
	}
	status.onRefreshing();
	try {
		const result = await refreshDownloads();
		await loadTasks();
		if (result.failures.length) {
			ElMessage.warning(result.failures[0]!.message);
		} else if (result.completed.length) {
			ElMessage.success('有任务已完成');
		} else if (!result.sampled) {
			ElMessage.info('没有正在下载的任务');
		}
	} catch (caught) {
		ElMessage.warning(describeError(caught, '刷新失败'));
	} finally {
		status.offRefreshing();
	}
}

async function placeTask(task: DownloadTaskView) {
	if (busyTask.value) {
		return;
	}
	busyTask.value = task.taskId;
	try {
		const updated = await placeDownload(task.taskId);
		await loadTasks();
		if (updated?.state === 'done') {
			ElMessage.success('已入库');
			notifyPlaced(updated);
		}
	} catch (caught) {
		ElMessage.warning(describeError(caught, '入库失败'));
		await loadTasks();
	} finally {
		busyTask.value = '';
	}
}

/** 下载器拿不到进度时由用户确认「已经下完了」，服务端随后尝试入库 */
async function retryTask(task: DownloadTaskView) {
	busyTask.value = task.taskId;
	try {
		await completeDownload(task.taskId);
		await loadTasks();
	} catch (caught) {
		ElMessage.warning(describeError(caught, '操作失败'));
	} finally {
		busyTask.value = '';
	}
}

async function cancelTask(task: DownloadTaskView) {
	busyTask.value = task.taskId;
	try {
		const result = await cancelDownload(task.taskId);
		if (result?.engineError) {
			ElMessage.warning(`已从列表移除，但下载器里没删掉：${result.engineError}`);
		}
		await loadTasks();
	} catch (caught) {
		ElMessage.warning(describeError(caught, '取消失败'));
	} finally {
		busyTask.value = '';
	}
}

/** 业务失败由响应拦截器抛普通 Error（消息已是中文），网络错误交给通用翻译 */
function describeError(caught: unknown, fallback: string) {
	if (caught instanceof Error && !('isAxiosError' in caught)) {
		return caught.message;
	}
	return getApiErrorMessage(caught) || fallback;
}
</script>

<style scoped lang="scss">
@use '@/scss/token.scss' as token;
@use '@/scss/mixin/text.scss' as text;
@use 'sass:map';

.source-search {
	display: flex;
	flex-direction: column;
	gap: 10px;
	flex: 1 1 auto;
	min-height: 0;
}

.search-bar {
	display: flex;
	gap: 10px;
	flex: 0 0 auto;
}

.tasks {
	display: flex;
	flex-direction: column;
	gap: 6px;
	flex: 0 0 auto;
	padding: 8px 10px;
	border-radius: token.$radius-lg;
	background-color: rgba(255, 255, 255, 0.04);
}

.tasks-head {
	display: flex;
	align-items: center;
	justify-content: space-between;

	.tasks-title {
		@include text.text(0.8125rem, 1.5, token.$text-color-primary);

		font-weight: 600;
	}
}

.task-list {
	display: flex;
	flex-direction: column;
	gap: 8px;
	margin: 0;
	padding: 0;
	list-style: none;
}

.task {
	display: grid;
	grid-template-columns: minmax(0, 1fr) auto;
	gap: 4px 10px;

	&--done {
		opacity: 0.6;
	}

	&--error .task-state {
		color: var(--el-color-danger);
	}
}

.task-main {
	display: flex;
	align-items: baseline;
	gap: 8px;
	grid-column: 1;
	min-width: 0;

	.task-title {
		overflow: hidden;

		@include text.text(0.8125rem, 1.5, token.$text-color-primary);

		white-space: nowrap;
		text-overflow: ellipsis;
	}

	.task-state {
		flex: 0 0 auto;

		@include text.text(0.6875rem, 1.5, map.get(token.$theme, 'l-7'));
	}
}

/*
 * 进度条自绘，与上传对话框同构（`.track` / `.fill` 的简化版）。
 * 不用 `el-progress`：它的 `status` 会把完成态强制染成 Element 绿色，条身颜色在深色主题里改不动。
 */
.task-bar {
	grid-column: 1;
	height: 4px;
	border-radius: 2px;
	overflow: hidden;
	background-color: rgba(255, 255, 255, 0.16);

	i {
		display: block;
		height: 100%;
		border-radius: inherit;
		background-image: linear-gradient(90deg, var(--el-color-primary), var(--el-color-primary-light-5));
		transition: width 0.3s ease;
	}
}

.task-actions {
	display: flex;
	align-items: center;
	gap: 2px;
	grid-column: 2;
	grid-row: 1 / span 2;
}

.hint {
	margin: 0;

	@include text.text(0.75rem, 1.5, map.get(token.$theme, 'l-6'));

	&.last-source {
		color: map.get(token.$theme, 'l-8');
	}

	// 后续动作说明：左侧一条主题色竖线，与「数据源」「上次来源」这类信息行区分开
	&.follow-up {
		padding-left: 8px;
		border-left: 2px solid map.get(token.$theme, 'primary');
		color: map.get(token.$theme, 'l-7');
	}
}

.error {
	margin: 0;

	@include text.text(0.8125rem, 1.5, var(--el-color-danger));
}

/**
 * 结果区。
 *
 * 高度由 flex 决定（`.source-search` 是抽屉体里的满高列，搜索框、提示、页脚都是 `flex: 0 0 auto`），
 * 所以这里 `height: auto` 让 flex 去算；不写 `max-height`，那是给「内容定高」的滚动区用的。
 */
.result {
	flex: 1 1 auto;
	height: auto;
	min-height: 0;
}

/** 滚动交给 `el-scrollbar`：内容侧留 8px，滑块才不会压住右侧的按钮与「N 条」 */
.result-body {
	display: flex;
	flex-direction: column;
	gap: 14px;
	padding-right: 8px;
}

/**
 * 字幕组 tab。
 *
 * 一颗胶囊 = 一个字幕组：名字 + 条目数（组内有多少条一眼可见），记忆里的那个额外挂「上次」。
 * 组多时换行而不是横向滚动——抽屉宽度固定，横向滚会把「还有别的组」藏起来。
 */
.group-tabs {
	display: flex;
	flex: 0 0 auto;
	flex-wrap: wrap;
	gap: 6px;
}

.group-tab {
	display: inline-flex;
	align-items: baseline;
	gap: 6px;
	max-width: 100%;
	padding: 5px 10px;
	border: 1px solid map.get(token.$theme, 'l-2');
	border-radius: 999px;
	background-color: rgba(255, 255, 255, 0.04);
	color: map.get(token.$theme, 'l-8');
	font-family: inherit;
	cursor: pointer;
	transition:
		border-color 0.15s ease,
		background-color 0.15s ease,
		color 0.15s ease;

	@include text.text(0.75rem, 1.4);

	&:hover {
		border-color: map.get(token.$theme, 'l-4');
		color: token.$text-color-primary;
	}

	// 选中态用主题色实底：五个 tab 并排时，靠描边深浅分不出「现在看的是哪一组」
	&.is-active {
		border-color: transparent;
		background-color: var(--el-color-primary);
		color: #fff;
	}

	.tab-name {
		overflow: hidden;
		max-width: 12em;
		white-space: nowrap;
		text-overflow: ellipsis;
	}

	.tab-count {
		font-variant-numeric: tabular-nums;
		opacity: 0.7;
	}

	.tab-remembered {
		padding: 0 5px;
		border-radius: 999px;
		background-color: rgba(#000, 0.3);
		font-size: 0.625rem;
		line-height: 1.4;
		opacity: 0.85;
	}
}

/** 「数据源」小标签：正文里唯一一处需要和普通说明文字区分开的东西 */
.source-tag {
	margin-right: 4px;
	padding: 1px 6px;
	border-radius: 6px;
	background-color: rgba(255, 255, 255, 0.1);
	color: map.get(token.$theme, 'l-8');
	font-size: 0.6875rem;
}

.items {
	display: flex;
	flex-direction: column;
	gap: 6px;
	margin: 0;
	padding: 0;
	list-style: none;
}

.item {
	display: grid;
	grid-template-columns: minmax(0, 1fr) auto;
	align-items: center;
	gap: 6px 12px;
	padding: 8px 10px;
	border-radius: token.$radius-lg;
	background-color: rgba(255, 255, 255, 0.04);
}

.item-main {
	display: flex;
	align-items: baseline;
	gap: 8px;
	min-width: 0;

	.episode {
		flex: 0 0 auto;

		@include text.text(0.75rem, 1.5, map.get(token.$theme, 'l-8'));

		font-variant-numeric: tabular-nums;
	}

	.title {
		overflow: hidden;

		@include text.text(0.8125rem, 1.5, token.$text-color-primary);

		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
	}
}

.item-meta {
	display: flex;
	gap: 10px;
	grid-column: 1;

	@include text.text(0.6875rem, 1.5, map.get(token.$theme, 'l-6'));
}

.item-actions {
	display: flex;
	gap: 6px;
	grid-column: 2;
	grid-row: 1 / span 2;
}

.actions {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 10px;
	flex: 0 0 auto;
	padding-top: 4px;

	.foot-hint {
		@include text.text(0.6875rem, 1.5, map.get(token.$theme, 'l-6'));
	}
}
</style>
