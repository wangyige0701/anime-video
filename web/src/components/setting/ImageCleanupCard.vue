<template>
	<SettingSection title="图片清理" hint="找出 .img 里没有被任何图集引用的图片并删除；删除不可撤销。" :meta="meta">
		<div class="toolbar">
			<p class="summary">{{ summary }}</p>
			<div class="actions">
				<!-- 清理进行中不允许重新扫描：扫描会清空当前任务，进度条就断了 -->
				<el-button size="small" :loading="status.scanning" :disabled="status.pruning" @click="runScan"
					>扫描</el-button
				>
				<el-button
					v-if="prunable.length"
					size="small"
					type="danger"
					:loading="status.pruning"
					@click="startPrune"
				>
					删除 {{ prunable.length }} 个文件
				</el-button>
			</div>
		</div>

		<!-- 进度：删除是后台任务，前端按 250ms 轮询同一个任务快照 -->
		<div v-if="job?.state === 'running'" class="progress">
			<div class="progress-head">
				<span>正在删除…</span>
				<span class="count">{{ job.done }} / {{ job.total }}</span>
			</div>
			<div class="track" role="progressbar" :aria-valuenow="job.done" :aria-valuemax="job.total">
				<i :style="{ width: `${percent}%` }"></i>
			</div>
		</div>
		<!-- 完成态只留一行提示，几秒后自动消失：100% 的进度条常驻会让人以为任务还在跑 -->
		<p v-else-if="status.showDone" class="done">清理完成：{{ doneText }}</p>

		<!-- 扫描结果：系列 + 文件名 + 体积 + 时间，一眼能判断这是不是自己还要的东西 -->
		<!-- 列表限高 + 内部滚动：一次可能扫出几百张，不能让面板无限长 -->
		<el-scrollbar v-if="items.length" class="list" max-height="260px">
			<div v-for="item in items" :key="`${item.seriesId}:${item.name}`" class="row">
				<span class="series" :title="item.seriesTitle">{{ item.seriesTitle }}</span>
				<span class="name" :title="item.name">{{ shortName(item.name) }}</span>
				<span class="size">{{ formatFileSize(item.size) }}</span>
				<span class="time">{{ formatMoment(item.modifiedAt) }}</span>
				<span v-if="item.protected" class="badge">刚创建，保留</span>
			</div>
		</el-scrollbar>
		<p v-else-if="status.scanned && !status.scanning" class="empty">没有零引用图片</p>

		<!-- 删除结果的明细：被跳过的每一项都说明原因，不是只给一个数字 -->
		<div v-if="failures.length" class="result">
			<p class="result-title">跳过 {{ failures.length }} 个：</p>
			<ul class="result-list">
				<li v-for="(item, index) in failures" :key="index">
					<span class="result-name">{{ shortName(item.name) || item.seriesId || '清理任务' }}</span>
					<span class="result-reason">{{ item.message }}</span>
				</li>
			</ul>
		</div>
	</SettingSection>
</template>

<script setup lang="ts">
import { ElMessage } from 'element-plus';
import type { ImagePruneItem, ImagePruneJob, ImagePruneScan } from '~types/videos';
import { getPruneJob, pruneUnusedImages, scanUnusedImages } from '@/api/imagePrune';
import { confirmDialog } from '@/utils/dialog/confirm';
import { formatFileSize, formatMoment } from '@/utils/format';
import { applyPruneResult } from '@/utils/imagePrune';
import SettingSection from './SettingSection.vue';

/**
 * 零引用图片清理。
 *
 * 三步：扫描（只读）→ 人看清单 → 确认后删除。删除在后台进行，进度按任务轮询，
 * 结束给出「删了几个、跳过几个、为什么跳过」的明细。
 *
 * 入口只在**有编辑权限**时渲染（`ImageCleanupCard` 由设置页按 `useEditable()` 决定是否挂载）；
 * 服务端还有一道：`/data` 的写接口只放行本机或管理码设备，扫描接口同样登记为受限。
 */

const status = useVueStatusRef('scanning', 'pruning', 'scanned', 'showDone');
const result = ref<ImagePruneScan | null>(null);
const job = ref<ImagePruneJob | null>(null);
/** 完成提示：进度条不常驻，收尾时换成一行提示，几秒后自动消失 */
const doneText = ref('');
/** 跳过明细单独存：完成提示消失后它仍要留着，供人逐条看原因 */
const failures = ref<ImagePruneJob['failed']>([]);
let pollTimer: number | null = null;
let doneTimer: number | null = null;

const items = computed<ImagePruneItem[]>(() => result.value?.items ?? []);
/** 只删「不是刚创建」的那些：十分钟内的文件可能是「已落盘、还没写进图集」的中间态 */
const prunable = computed(() => items.value.filter((item) => !item.protected));

const summary = computed(() => {
	if (status.scanning) {
		return '正在扫描 .img 目录…';
	}
	if (!result.value) {
		return '扫描会列出所有 .img 文件里没有被系列或季的图集引用的那些。';
	}
	const { total, referenced } = result.value;
	if (!items.value.length) {
		// 清单空有两种原因：本来就没有零引用（全部有引用），或上一次清理把它们删掉了。
		// 后者再说「全部都有引用」就是错的——`total` 已经把删掉的数量减去。
		return referenced >= total
			? `共 ${total} 张图片，全部都有引用，没有可清理的。`
			: `共 ${total} 张图片，${referenced} 张被引用，没有待清理的。`;
	}
	return `共 ${total} 张图片，${referenced} 张被引用；零引用 ${items.value.length} 张（可删除 ${prunable.value.length} 张，${formatFileSize(result.value.unusedBytes)}）。`;
});

const percent = computed(() => {
	const current = job.value;
	if (!current || current.total <= 0) {
		return 0;
	}
	return Math.min(100, Math.round((current.done / current.total) * 100));
});

const meta = computed(() => {
	if (!result.value) {
		return [{ label: '状态', value: '未扫描' }];
	}
	return [
		{ label: '图片总数', value: String(result.value.total) },
		{ label: '零引用', value: String(items.value.length) },
		{ label: '可释放', value: formatFileSize(result.value.unusedBytes) },
	];
});

/** 文件名只显示 `.img/` 之后的段：整列都是 `.img/` 前缀，留着只是噪声 */
function shortName(name: string) {
	return name.replace(/^\.img\//, '');
}

async function scanImages() {
	status.onScanning();
	resetPruneState();
	try {
		result.value = await scanUnusedImages();
		status.onScanned();
	} catch (error) {
		ElMessage.error(`扫描失败：${(error as Error).message}`);
	} finally {
		status.offScanning();
	}
}

function runScan() {
	void scanImages();
}

/** 新任务开始前清掉上一次的进度、完成提示与跳过明细，避免两轮结果叠在一起 */
function resetPruneState() {
	clearDoneTimer();
	job.value = null;
	failures.value = [];
	status.offShowDone();
	doneText.value = '';
}

async function startPrune() {
	const targets = prunable.value;
	if (!targets.length) {
		return;
	}
	const confirmed = await confirmDialog({
		title: '删除零引用图片',
		message: `将从磁盘删除 ${targets.length} 个文件（${formatFileSize(result.value?.unusedBytes ?? 0)}），删除后无法恢复，被图集引用的图片不会被删。`,
		confirmText: '删除',
		danger: true,
	});
	if (!confirmed) {
		return;
	}
	resetPruneState();
	status.onPruning();
	try {
		const started = await pruneUnusedImages(targets.map((item) => ({ seriesId: item.seriesId, name: item.name })));
		job.value = started;
		watchJob(started.id);
	} catch (error) {
		status.offPruning();
		ElMessage.error(`清理失败：${(error as Error).message}`);
	}
}

/**
 * 轮询任务直到结束。
 *
 * 不用 SSE：清理是用户主动触发的一次性动作，结束就停；轮询在这里更简单，
 * 也不会因为事件流断开而让进度卡住。
 */
function watchJob(jobId: string) {
	stopPolling();
	const tick = async () => {
		try {
			const snapshot = await getPruneJob(jobId);
			job.value = snapshot;
			if (snapshot.state !== 'done') {
				pollTimer = window.setTimeout(tick, 250);
				return;
			}
			status.offPruning();
			pollTimer = null;
			// 删除结果落定：已删项从清单、总数与可释放体积里一起摘掉
			if (result.value) {
				result.value = applyPruneResult(result.value, snapshot.deleted);
			}
			failures.value = snapshot.failed;
			const skipped = snapshot.failed.length;
			doneText.value = skipped
				? `已删除 ${snapshot.deleted.length} 个文件，${skipped} 个被跳过`
				: `已删除 ${snapshot.deleted.length} 个文件`;
			ElMessage.success(doneText.value);
			// 完成提示短暂停留后消失；跳过明细留在页面上，不受这个计时影响
			status.onShowDone();
			scheduleDoneHide();
		} catch (error) {
			status.offPruning();
			stopPolling();
			// 任务查询失败（过期 / 网络）不能让进度条永远停在「正在删除…」：
			// 清掉快照，提示重新扫描拿到真实结果。
			resetPruneState();
			ElMessage.error(`读取清理进度失败，请重新扫描确认结果：${(error as Error).message}`);
		}
	};
	pollTimer = window.setTimeout(tick, 250);
}

function stopPolling() {
	if (pollTimer !== null) {
		window.clearTimeout(pollTimer);
		pollTimer = null;
	}
}

/** 完成提示的停留时长：够读完「删了几个、跳过几个」，又不至于一直占着一块地方 */
const DONE_HIDE_MS = 2800;

function scheduleDoneHide() {
	clearDoneTimer();
	doneTimer = window.setTimeout(() => {
		status.offShowDone();
		doneTimer = null;
	}, DONE_HIDE_MS);
}

function clearDoneTimer() {
	if (doneTimer !== null) {
		window.clearTimeout(doneTimer);
		doneTimer = null;
	}
}

onBeforeUnmount(() => {
	stopPolling();
	clearDoneTimer();
});
</script>

<style scoped lang="scss">
@use '@/scss/token.scss' as token;
@use '@/scss/mixin/text.scss' as text;
@use 'sass:map';

.toolbar {
	display: flex;
	align-items: center;
	gap: 12px;
}

.summary {
	flex: 1;
	min-width: 0;
	margin: 0;

	@include text.text(0.8125rem, 1.6, map.get(token.$theme, 'l-7'));
}

.actions {
	display: flex;
	flex: 0 0 auto;
	gap: 8px;
}

.progress {
	display: flex;
	flex-direction: column;
	gap: 6px;
}

/**
 * 完成提示。
 *
 * 进度条到 100% 后直接收掉，换成这一行；颜色用与同步对话框一致的「保持」绿，
 * 不用主题色——任务已经结束，这里不该再像进行中的控件。
 */
.done {
	display: flex;
	align-items: center;
	gap: 6px;
	margin: 0;
	@include text.text(0.75rem, 1.6, #8fd67a);

	&::before {
		content: '';
		width: 5px;
		height: 5px;
		border-radius: 50%;
		background-color: currentColor;
	}
}

.progress-head {
	display: flex;
	justify-content: space-between;

	@include text.text(0.75rem, 1.5, map.get(token.$theme, 'l-7'));
}

.count {
	font-variant-numeric: tabular-nums;
}

/**
 * 自绘轨道条，不用 `el-progress`：它的完成态会被强制染成 Element 绿，
 * 深色主题下和整页强调色不一致（上传对话框与下载进度都因此自绘）。
 */
.track {
	height: 4px;
	border-radius: 2px;
	overflow: hidden;
	background-color: rgba(255, 255, 255, 0.14);

	i {
		display: block;
		height: 100%;
		border-radius: inherit;
		background-image: linear-gradient(90deg, var(--el-color-primary), var(--el-color-primary-light-5));
		transition: width 0.25s ease;
	}
}

/**
 * 滚动列表。
 *
 * 用 `el-scrollbar` 而不是原生滚动条：原生那条在 Windows 上带箭头灰轨，与深色界面不搭；
 * 全局主题（`assets/elements/scrollbar.scss`）已经把它改成同色系细条。
 * 高度上限免得几百张图把整块面板撑到几屏长。
 */
.list {
	border: 1px solid rgba(255, 255, 255, 0.07);
	border-radius: token.$radius-base;

	:deep(.el-scrollbar__view) {
		display: flex;
		flex-direction: column;
	}
}

.row {
	display: grid;
	grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr) 58px 108px auto;
	align-items: center;
	gap: 10px;
	padding: 7px 10px;

	@include text.text(0.75rem, 1.5, map.get(token.$theme, 'l-8'));

	&:not(:last-child) {
		border-bottom: 1px solid rgba(255, 255, 255, 0.05);
	}
}

.series,
.name {
	overflow: hidden;
	white-space: nowrap;
	text-overflow: ellipsis;
}

.name {
	color: map.get(token.$theme, 'l-6');
	font-variant-numeric: tabular-nums;
}

.size,
.time {
	font-variant-numeric: tabular-nums;
	text-align: right;
	white-space: nowrap;
	color: map.get(token.$theme, 'l-6');
}

.badge {
	padding: 1px 6px;
	border-radius: 999px;

	@include text.text(0.6875rem, 1.5, map.get(token.$theme, 'l-7'));

	background-color: rgba(255, 255, 255, 0.1);
	white-space: nowrap;
}

.empty {
	margin: 0;

	@include text.text(0.8125rem, 1.6, map.get(token.$theme, 'l-5'));
}

.result {
	display: flex;
	flex-direction: column;
	gap: 4px;
}

.result-title {
	margin: 0;

	@include text.text(0.75rem, 1.5, map.get(token.$theme, 'l-6'));
}

.result-list {
	margin: 0;
	padding-left: 18px;

	@include text.text(0.75rem, 1.6, map.get(token.$theme, 'l-6'));
}

.result-name {
	color: map.get(token.$theme, 'l-7');
	font-variant-numeric: tabular-nums;
}

.result-reason::before {
	content: ' — ';
}
</style>
