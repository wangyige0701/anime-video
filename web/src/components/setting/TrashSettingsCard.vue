<template>
	<SettingSection
		title="回收站"
		hint="换源时被替换下来的旧视频会暂存在各库根的 .trash/episodes；这里的删除不可恢复，还想留一份的话先从资源管理器复制出去。"
		:meta="meta"
		:loading="status.loading"
	>
		<div class="toolbar">
			<p class="summary">{{ summary }}</p>
			<div class="actions">
				<el-button size="small" :loading="status.loading" :disabled="status.deleting" @click="load"
					>刷新</el-button
				>
				<el-button v-if="view?.count" size="small" type="danger" :loading="status.deleting" @click="clearAll">
					全部清空
				</el-button>
			</div>
		</div>

		<!-- 按库根分组：同一批旧片源来自同一个根，清空也按根做 -->
		<el-scrollbar v-if="view?.roots.length" class="list" max-height="320px">
			<section v-for="root in view.roots" :key="root.root" class="group">
				<header class="group-head">
					<span class="root" :title="root.root">{{ root.root }}</span>
					<span class="group-count">{{ root.count }} 个 · {{ formatFileSize(root.size) }}</span>
					<el-button
						class="group-clear"
						size="small"
						text
						:disabled="status.deleting"
						@click="clearRoot(root)"
					>
						清空
					</el-button>
				</header>
				<div v-for="file in root.files" :key="file.name" class="row">
					<!-- 文件名里带时间戳前缀，列表只显示去掉前缀的部分；全名交给 tooltip -->
					<el-tooltip :content="file.name" placement="top" :show-after="300" :hide-after="0">
						<span class="name">{{ shortName(file.name) }}</span>
					</el-tooltip>
					<span class="size">{{ formatFileSize(file.size) }}</span>
					<span class="time">{{ formatTime(file.modifiedAt) }}</span>
					<el-button
						class="remove"
						size="small"
						text
						:disabled="status.deleting"
						@click="removeFile(root, file)"
					>
						删除
					</el-button>
				</div>
			</section>
		</el-scrollbar>
		<p v-else-if="!status.loading" class="empty">回收站是空的</p>
	</SettingSection>
</template>

<script setup lang="ts">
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
 * 翻隐藏目录。这里列出所有根的占用，支持单个删除、按根清空、全部清空。
 *
 * 只做删除，不做恢复：把文件搬回季目录会让集 id 再变一次，播放进度与历史又得重映射。
 * 目录本身始终保留（只删里面的文件），换源随时还能往里放。
 */

const status = useVueStatusRef('loading', 'deleting');
const view = ref<TrashView | null>(null);

const meta = computed(() => [
	{ label: '文件', value: `${view.value?.count ?? 0} 个` },
	{ label: '占用', value: formatFileSize(view.value?.size ?? 0) },
]);

const summary = computed(() => {
	if (!view.value) {
		return '正在读取回收站…';
	}
	if (!view.value.count) {
		return '没有待清理的文件。换源替换下来的旧片源会出现在这里。';
	}
	return `${view.value.roots.length} 个库根共 ${view.value.count} 个文件，占用 ${formatFileSize(view.value.size)}。`;
});

async function load() {
	status.onLoading();
	try {
		view.value = await getLibraryTrash();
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

async function runDelete(root: string, names?: string[]) {
	status.onDeleting();
	try {
		const result = await deleteLibraryTrash(root, names);
		view.value = await getLibraryTrash();
		ElMessage.success(
			result.deleted
				? `已删除 ${result.deleted} 个文件，释放 ${formatFileSize(result.freed)}`
				: '这些文件已经不在了，列表已刷新',
		);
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
	await runDelete(root.root, [file.name]);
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
	await runDelete(root.root);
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
	status.onDeleting();
	try {
		let deleted = 0;
		let freed = 0;
		// 逐根发：服务端的删除单位是「一个根 + 文件名」，一个根失败不该拖住其它根
		for (const root of roots) {
			const result = await deleteLibraryTrash(root.root);
			deleted += result.deleted;
			freed += result.freed;
		}
		view.value = await getLibraryTrash();
		ElMessage.success(`已删除 ${deleted} 个文件，释放 ${formatFileSize(freed)}`);
	} catch (error) {
		ElMessage.error(`删除失败：${(error as Error).message}`);
	} finally {
		status.offDeleting();
	}
}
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

.list {
	border: 1px solid rgba(255, 255, 255, 0.07);
	border-radius: token.$radius-base;

	:deep(.el-scrollbar__view) {
		display: flex;
		flex-direction: column;
	}
}

.group {
	&:not(:last-child) {
		border-bottom: 1px solid rgba(255, 255, 255, 0.05);
	}
}

/** 根名与统计同一行：根名可能很长（网络盘路径），统计与清空钉在右端 */
.group-head {
	display: flex;
	align-items: center;
	gap: 10px;
	padding: 7px 10px;
	background-color: rgba(255, 255, 255, 0.03);

	@include text.text(0.75rem, 1.5, map.get(token.$theme, 'l-8'));
}

.root {
	flex: 1;
	min-width: 0;
	overflow: hidden;
	white-space: nowrap;
	text-overflow: ellipsis;
	font-variant-numeric: tabular-nums;
}

.group-count {
	flex: 0 0 auto;
	font-variant-numeric: tabular-nums;
	color: map.get(token.$theme, 'l-6');
}

.group-clear {
	flex: 0 0 auto;
	height: auto;
	padding: 0;
	color: map.get(token.$theme, 'l-6');
	font-size: 0.75rem;

	&:hover,
	&:focus-visible {
		color: map.get(token.$theme, 'l-9');
		background-color: transparent;
	}
}

.row {
	display: grid;
	grid-template-columns: minmax(0, 1fr) 58px 108px auto;
	align-items: center;
	gap: 10px;
	padding: 7px 10px;

	@include text.text(0.75rem, 1.5, map.get(token.$theme, 'l-8'));

	&:not(:last-child) {
		border-bottom: 1px solid rgba(255, 255, 255, 0.05);
	}
}

.name {
	overflow: hidden;
	white-space: nowrap;
	text-overflow: ellipsis;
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

.remove {
	flex: 0 0 auto;
	height: auto;
	padding: 0;
	color: map.get(token.$theme, 'l-6');
	font-size: 0.75rem;

	&:hover,
	&:focus-visible {
		color: var(--el-color-danger);
		background-color: transparent;
	}
}

.empty {
	margin: 0;

	@include text.text(0.8125rem, 1.6, map.get(token.$theme, 'l-5'));
}
</style>
