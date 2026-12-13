<template>
	<SettingSection
		title="回收站"
		hint="换源时被替换下来的旧视频会暂存在各库根的 .trash/episodes；这里的删除不可恢复，还想留一份的话先从资源管理器复制出去。"
		:meta="meta"
		:loading="status.loading"
	>
		<div class="toolbar">
			<div class="actions">
				<el-button
					class="action-text el-button--panel"
					size="small"
					text
					:loading="status.loading"
					:disabled="status.deleting"
					@click="load"
				>
					刷新
				</el-button>
				<!-- 选中后的主操作：文字按钮 + 加粗，不用 Element 默认的 danger 实心块（橙红在紫色主题里很跳） -->
				<el-button
					v-if="selectedCount"
					class="action-text el-button--panel is-strong"
					size="small"
					type="danger"
					text
					:loading="status.deleting"
					@click="removeSelected"
				>
					删除选中 {{ selectedCount }} 个
				</el-button>
				<el-button
					v-else-if="view?.count"
					class="action-text el-button--panel"
					size="small"
					type="danger"
					text
					:loading="status.deleting"
					@click="clearAll"
				>
					全部清空
				</el-button>
			</div>
		</div>

		<!-- 按库根分组：同一批旧片源来自同一个根，清空也按根做 -->
		<el-scrollbar v-if="view?.roots.length" class="list" max-height="360px">
			<section v-for="root in view.roots" :key="root.root" class="group">
				<header class="group-head">
					<!-- 组级全选：一半选中时是 indeterminate，与逐行勾选共用同一份状态 -->
					<el-checkbox
						class="check"
						:model-value="groupState(root).all"
						:indeterminate="groupState(root).some"
						:disabled="status.deleting"
						aria-label="全选这个库根"
						@change="toggleGroup(root)"
					/>
					<el-icon class="group-icon"><FolderOpened /></el-icon>
					<span class="root" :title="root.root">{{ root.root }}</span>
					<span class="group-count">{{ root.count }} 个 · {{ formatFileSize(root.size) }}</span>
					<el-button
						class="group-clear el-button--panel"
						size="small"
						type="danger"
						text
						:disabled="status.deleting"
						@click="clearRoot(root)"
					>
						清空
					</el-button>
				</header>

				<div
					v-for="file in root.files"
					:key="file.name"
					class="row"
					:class="{ 'is-selected': selected.has(keyOf(root.root, file.name)) }"
				>
					<el-checkbox
						class="check"
						:model-value="selected.has(keyOf(root.root, file.name))"
						:disabled="status.deleting"
						:aria-label="`选择 ${file.name}`"
						@change="toggleFile(root, file)"
					/>
					<!-- 文件名带时间戳前缀，列表只显示去掉前缀的部分；全名交给 tooltip -->
					<el-tooltip :content="file.name" placement="top" :show-after="300" :hide-after="0">
						<span class="name">{{ shortName(file.name) }}</span>
					</el-tooltip>
					<span class="size">{{ formatFileSize(file.size) }}</span>
					<span class="time">{{ formatTime(file.modifiedAt) }}</span>
					<el-tooltip content="删除这个文件" placement="top" :show-after="300" :hide-after="0">
						<el-button
							class="remove el-button--panel"
							type="danger"
							text
							size="small"
							:disabled="status.deleting"
							@click="removeFile(root, file)"
						>
							<el-icon><Delete /></el-icon>
						</el-button>
					</el-tooltip>
				</div>
			</section>
		</el-scrollbar>

		<div v-else-if="!status.loading" class="empty">
			<el-icon class="empty-icon"><Delete /></el-icon>
			<p class="empty-title">回收站是空的</p>
			<p class="empty-hint">换源替换下来的旧片源会出现在这里，可以逐个删除或清空。</p>
		</div>
	</SettingSection>
</template>

<script setup lang="ts">
import { Delete, FolderOpened } from '@element-plus/icons-vue';
import { ElMessage } from 'element-plus';
import type { TrashFile, TrashRoot, TrashView } from '@/@types/library-trash';
import { deleteLibraryTrash, getLibraryTrash } from '@/api/library';
import { confirmDialog } from '@/utils/dialog/confirm';
import { formatFileSize, formatMoment } from '@/utils/format';
import SettingSection from './SettingSection.vue';

/**
 * 回收站管理。
 *
 * 换源把旧片源移进 `<库根>/.trash/episodes` 后就再没有出口——之前只能去资源管理器
 * 翻隐藏目录。这里列出所有根的占用，支持**逐个勾选**后批量删除、行内单个删除、
 * 按根清空、全部清空。
 *
 * 只做删除，不做恢复：把文件搬回季目录会让集 id 再变一次，播放进度与历史又得重映射。
 * 目录本身始终保留（只删里面的文件），换源随时还能往里放。
 *
 * 选择用 `root + name` 做键：不同库根可能有一模一样的文件名（同一集在不同根换过源）。
 */

/** 一次 DELETE 最多带多少个文件名：查询串有长度上限，长文件名要留余量 */
const DELETE_BATCH_SIZE = 20;

const status = useVueStatusRef('loading', 'deleting');
const view = ref<TrashView | null>(null);
/** 勾选的「根 + 文件名」。整集合替换，避免 Set 的原地修改逃过响应式 */
const selected = ref<Set<string>>(new Set());

const meta = computed(() => [
	{ label: '文件', value: `${view.value?.count ?? 0} 个` },
	{ label: '占用', value: formatFileSize(view.value?.size ?? 0) },
]);

const selectedCount = computed(() => selected.value.size);

function keyOf(root: string, name: string) {
	return `${root}\u0000${name}`;
}

/** 某组的勾选态：全选 / 部分选中（indeterminate） */
function groupState(root: TrashRoot) {
	const picked = root.files.filter((file) => selected.value.has(keyOf(root.root, file.name))).length;
	return {
		all: root.files.length > 0 && picked === root.files.length,
		some: picked > 0 && picked < root.files.length,
	};
}

function toggleFile(root: TrashRoot, file: TrashFile) {
	const next = new Set(selected.value);
	const key = keyOf(root.root, file.name);
	if (next.has(key)) {
		next.delete(key);
	} else {
		next.add(key);
	}
	selected.value = next;
}

function toggleGroup(root: TrashRoot) {
	const all = groupState(root).all;
	const next = new Set(selected.value);
	for (const file of root.files) {
		const key = keyOf(root.root, file.name);
		if (all) {
			next.delete(key);
		} else {
			next.add(key);
		}
	}
	selected.value = next;
}

async function load() {
	status.onLoading();
	try {
		view.value = await getLibraryTrash();
		// 列表换了，旧的勾选可能指向已经不存在的文件
		selected.value = new Set();
	} catch (error) {
		ElMessage.error(`读取回收站失败：${(error as Error).message}`);
	} finally {
		status.offLoading();
	}
}

onMounted(() => {
	void load();
});

/** 去掉换源时加的时间戳前缀（`20261213182031-` / 重名时 `20261213182031-2-`） */
function shortName(name: string) {
	return name.replace(/^\d{14}(-\d+)?-/, '');
}

function formatTime(iso: string) {
	const ms = Date.parse(iso);
	return formatMoment(Number.isFinite(ms) ? ms : 0);
}

/**
 * 按根分组提交删除。
 *
 * 服务端的删除单位是「一个根 + 一批文件名」，所以勾选跨多个根时要逐根发；
 * 一个根失败不该拖住其它根，最后统一刷新一次列表。
 */
async function deleteByKeys(keys: Array<{ root: string; name: string }>) {
	const groups = new Map<string, string[]>();
	for (const item of keys) {
		const names = groups.get(item.root) ?? [];
		names.push(item.name);
		groups.set(item.root, names);
	}
	let deleted = 0;
	let freed = 0;
	// 每批 20 个：文件名可能很长（番剧发布名常见 80+ 字符），一次全塞进查询串会顶到 URL 上限
	try {
		for (const [root, names] of groups) {
			for (let index = 0; index < names.length; index += DELETE_BATCH_SIZE) {
				const result = await deleteLibraryTrash(root, names.slice(index, index + DELETE_BATCH_SIZE));
				deleted += result.deleted;
				freed += result.freed;
			}
		}
	} finally {
		// 中途某一批失败时，前面几批**已经删掉了**：列表必须跟着刷新，
		// 否则用户会对着已经不存在的文件反复点删除（每次都报「删除失败」）
		await load();
	}
	ElMessage.success(
		deleted ? `已删除 ${deleted} 个文件，释放 ${formatFileSize(freed)}` : '这些文件已经不在了，列表已刷新',
	);
}

async function runDelete(task: () => Promise<void>) {
	status.onDeleting();
	try {
		await task();
	} catch (error) {
		ElMessage.error(`删除失败：${(error as Error).message}`);
	} finally {
		status.offDeleting();
	}
}

async function removeFile(root: TrashRoot, file: TrashFile) {
	const confirmed = await confirmDialog({
		title: '删除回收文件',
		message: `将从磁盘删除「${shortName(file.name)}」（${formatFileSize(file.size)}），删除后无法恢复。`,
		confirmText: '删除',
		danger: true,
	});
	if (!confirmed) {
		return;
	}
	await runDelete(() => deleteByKeys([{ root: root.root, name: file.name }]));
}

async function removeSelected() {
	const keys: Array<{ root: string; name: string }> = [];
	let totalSize = 0;
	for (const root of view.value?.roots ?? []) {
		for (const file of root.files) {
			if (selected.value.has(keyOf(root.root, file.name))) {
				keys.push({ root: root.root, name: file.name });
				totalSize += file.size;
			}
		}
	}
	if (!keys.length) {
		return;
	}
	const confirmed = await confirmDialog({
		title: `删除选中的 ${keys.length} 个文件`,
		message: `将从磁盘删除这 ${keys.length} 个文件（共 ${formatFileSize(totalSize)}），删除后无法恢复。`,
		confirmText: '删除',
		danger: true,
	});
	if (!confirmed) {
		return;
	}
	await runDelete(() => deleteByKeys(keys));
}

async function clearRoot(root: TrashRoot) {
	const confirmed = await confirmDialog({
		title: '清空这个库根的回收站',
		message: `将删除「${root.root}」回收站里的 ${root.count} 个文件（${formatFileSize(root.size)}），删除后无法恢复。`,
		confirmText: '清空',
		danger: true,
	});
	if (!confirmed) {
		return;
	}
	await runDelete(() => deleteByKeys(root.files.map((file) => ({ root: root.root, name: file.name }))));
}

async function clearAll() {
	const roots = view.value?.roots ?? [];
	if (!roots.length) {
		return;
	}
	const confirmed = await confirmDialog({
		title: '清空全部回收站',
		message: `将删除 ${roots.length} 个库根里的 ${view.value?.count ?? 0} 个文件（${formatFileSize(view.value?.size ?? 0)}），删除后无法恢复。`,
		confirmText: '全部清空',
		danger: true,
	});
	if (!confirmed) {
		return;
	}
	await runDelete(async () => {
		const keys = roots.flatMap((root) => root.files.map((file) => ({ root: root.root, name: file.name })));
		await deleteByKeys(keys);
	});
}
</script>

<style scoped lang="scss">
@use '@/scss/token.scss' as token;
@use '@/scss/mixin/text.scss' as text;
@use 'sass:map';

.toolbar {
	display: flex;
	justify-content: flex-end;
	gap: 4px;
	margin-bottom: 2px;
}

/**
 * 顶部两个动作的尺寸。
 *
 * 配色交给 `assets/elements/button.scss` 的 `.el-button--panel`（文字按钮 + 深色 hover，
 * danger 变体默认弱灰、悬停才变红）——这里只压高度与内边距，不写第二套颜色。
 */
.action-text {
	height: 24px;
	padding: 0 6px;
	font-weight: 400;
}

/** 选中后的「删除选中」是当前主操作：字重提一档，与旁边的「刷新」分出主次 */
.action-text.is-strong {
	font-weight: 500;
}

.list {
	:deep(.el-scrollbar__view) {
		display: flex;
		flex-direction: column;
	}
}

.group {
	&:not(:last-child) {
		margin-bottom: 10px;
	}
}

/**
 * 组标题。
 *
 * 不套深色底：列表里已经有两层结构（库根 / 文件），底色再叠一层会像一块脏补丁。
 * 层级靠「细分隔线 + 图标 + 字色」表达，行只负责 hover 与选中态。
 * 左侧内边距比文件行小：父级勾选框贴边，子项整体右移。
 */
.group-head {
	display: flex;
	align-items: center;
	gap: 8px;
	padding: 8px 4px 6px 0;
	border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}

.group-icon {
	flex: 0 0 auto;
	font-size: 13px;
	color: map.get(token.$theme, 'l-5');
}

.root {
	flex: 1;
	min-width: 0;
	overflow: hidden;
	white-space: nowrap;
	text-overflow: ellipsis;
	font-variant-numeric: tabular-nums;

	@include text.text(0.75rem, 1.5, map.get(token.$theme, 'l-8'));
}

/** 统计用小字靠右，不再做胶囊：胶囊在 11px 字号下只剩一圈灰边，反而显脏 */
.group-count {
	flex: 0 0 auto;
	font-variant-numeric: tabular-nums;

	@include text.text(0.6875rem, 1.5, map.get(token.$theme, 'l-5'));
}

.group-clear {
	flex: 0 0 auto;
	height: 20px;
	padding: 0 4px;
	font-size: 0.6875rem;
	opacity: 0.7;

	&:hover,
	&:focus-visible {
		opacity: 1;
	}
}

/**
 * 文件行。
 *
 * 列宽固定（勾选 18 / 文件名弹性 / 大小 72 / 时间 96 / 删除 24）：文件名过长只截断
 * 自己那一列，不会把大小与时间挤成两行。行之间不画分隔线，靠 hover 底色定位。
 */
.row {
	display: grid;
	grid-template-columns: 18px minmax(0, 1fr) 72px 96px 24px;
	align-items: center;
	gap: 10px;
	padding: 5px 4px 5px 20px;
	border-radius: token.$radius-sm;
	transition: background-color 0.15s ease;

	@include text.text(0.75rem, 1.5, map.get(token.$theme, 'l-8'));

	&:hover {
		background-color: rgba(255, 255, 255, 0.05);
	}

	&.is-selected {
		background-color: rgba(255, 255, 255, 0.09);
	}

	/** 单条删除常驻：默认压到 55% 不抢视线，悬停或选中时提亮 */
	&:hover .remove,
	&.is-selected .remove {
		opacity: 1;
	}
}

.check {
	height: auto;

	:deep(.el-checkbox__label) {
		display: none;
	}
}

.name {
	overflow: hidden;
	white-space: nowrap;
	text-overflow: ellipsis;
	color: map.get(token.$theme, 'l-8');
	font-variant-numeric: tabular-nums;
}

.size,
.time {
	font-variant-numeric: tabular-nums;
	text-align: right;
	white-space: nowrap;

	@include text.text(0.6875rem, 1.5, map.get(token.$theme, 'l-5'));
}

.size {
	color: map.get(token.$theme, 'l-6');
}

/** 颜色与 hover 交给全局 `.el-button--panel.is-danger`，这里只管弱化与过渡 */
.remove {
	height: 20px;
	padding: 0;
	opacity: 0.55;
	transition: opacity 0.15s ease;
}

.empty {
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 2px;
	padding: 26px 0 20px;
	text-align: center;
}

.empty-icon {
	margin-bottom: 6px;
	font-size: 28px;
	color: map.get(token.$theme, 'l-3');
}

.empty-title {
	margin: 0;

	@include text.text(0.8125rem, 1.6, map.get(token.$theme, 'l-7'));
}

.empty-hint {
	margin: 0;

	@include text.text(0.75rem, 1.6, map.get(token.$theme, 'l-5'));
}
</style>
