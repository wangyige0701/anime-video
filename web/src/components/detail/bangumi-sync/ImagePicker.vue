<template>
	<div class="image-picker">
		<div class="sources">
			<el-segmented v-model="source" :options="SOURCE_OPTIONS" />
			<span class="hint">{{ hintText }}</span>
		</div>
		<div v-if="source === 'bangumi'" class="size-row">
			<el-segmented v-model="selectedSize" :options="SIZE_OPTIONS" />
			<span class="size-count">已选 {{ currentSizeSelectedCount }}/{{ currentSizePicks.length }}</span>
			<el-button size="small" text :disabled="!currentSizePicks.length" @click="toggleCurrentSize">
				{{ currentSizeSelectedCount === currentSizePicks.length ? '取消当前规格' : '全选当前规格' }}
			</el-button>
		</div>

		<!--
			图片池统一用 `el-scrollbar`：原生滚动条在 Windows 上是带箭头的灰轨道，
			与深色面板完全不搭（项目里只有 `el-scrollbar` 一套滚动条主题）。
			两个来源共用一个滚动容器，切换分段时滚动位置也不会留在另一份内容上。
		-->
		<el-scrollbar class="pool" max-height="min(440px, calc(100dvh - 390px))">
			<div class="pool-body">
				<!-- 远程图：只渲染缩略图，选中后再决定是否下载 -->
				<template v-if="source === 'bangumi'">
					<div v-for="group in remoteGroups" :key="group.subjectId" class="pool-group">
						<p class="group-label">
							{{ group.label }}
							<span class="group-size">{{ group.picks.length }} 张</span>
						</p>
						<div class="grid">
							<button
								v-for="pick in group.picks"
								:key="pick.key"
								class="cell"
								:class="{ picked: pickedKeys.has(pick.key) }"
								:title="pick.label"
								@click="toggle(pick)"
							>
								<img :src="pick.url" :alt="pick.label" loading="lazy" />
								<span class="cell-tag">{{ pick.label }}</span>
								<el-icon v-if="pickedKeys.has(pick.key)" class="cell-check"><Check /></el-icon>
							</button>
						</div>
					</div>
					<p v-if="!remoteGroups.length" class="empty">这个节点绑定的条目没有可下载的封面</p>
				</template>

				<!-- 已有图：`.img/` 里的文件，含未被引用的 -->
				<template v-else>
					<p v-if="loadingLocal" class="empty">正在读取已有图片…</p>
					<div v-else-if="localFiles.length" class="grid">
						<button
							v-for="file in localFiles"
							:key="file.name"
							class="cell"
							:class="{ picked: pickedKeys.has(localKey(file.name)) }"
							:title="file.name"
							@click="toggleLocal(file.name)"
						>
							<img :src="imageUrl(file.name)" :alt="file.name" loading="lazy" />
							<span class="cell-tag">{{ baseName(file.name) }}</span>
							<el-icon v-if="pickedKeys.has(localKey(file.name))" class="cell-check"><Check /></el-icon>
						</button>
					</div>
					<p v-else class="empty">`.img` 里还没有图片</p>
				</template>
			</div>
		</el-scrollbar>

		<div class="selected">
			<div class="selected-head">
				<span class="selected-title">已选 {{ localPicks.length }} 张</span>
				<span class="selected-hint">拖动可调整顺序，第一张就是封面</span>
			</div>
			<!-- 已选区单独滚动，图片再多也不把外层页脚推离视口。 -->
			<el-scrollbar max-height="min(180px, calc((100dvh - 430px) / 2))">
				<div ref="listRef" class="selected-list">
					<div v-for="(pick, index) in localPicks" :key="pick.key" class="selected-item">
						<img :src="pick.url" :alt="pick.key" />
						<span v-if="index === 0" class="first-tag">封面</span>
						<button class="item-remove" title="移除" @click="remove(pick.key)">×</button>
					</div>
				</div>
			</el-scrollbar>
			<p v-if="!localPicks.length" class="empty">还没有选择任何图片</p>
		</div>
	</div>
</template>

<script setup lang="ts">
import type { BangumiImageSize, BangumiPreviewSubject } from '@/@types/bangumi-sync';
import type { SeriesImageFile } from '~types/videos';
import { Check } from '@element-plus/icons-vue';
import { getImageUrl } from '~shared/server-route-config';
import { useDraggable } from 'vue-draggable-plus';
import type { DialogManager } from '@/utils/dialog';
import { getSeriesImages } from '@/api/series';
import {
	appendUniqueImagePicks,
	createLocalPick,
	localPickKey,
	remoteGroupsForSize,
	type ImagePick,
} from '@/utils/bangumiImagePick';
import { getSeriesPath } from '@/utils/series';

/**
 * 同步确认页的图片选择面板。
 *
 * 两栏来源 + 一个已选区：远程图只看缩略图，选中后**不下载**，
 * 下载发生在点「开始同步」时（否则用户每点一张就多一次网络请求与一次写盘）。
 * 已选区是可拖动的有序列表，顺序就是最终图集顺序，首张是封面。
 *
 * 上传本地文件不在这一栏：它依赖分片上传会话（P8），在那之前
 * 放着输入框只会让人点了没反应。
 */
const props = defineProps<{
	/** 这个节点可选的条目（已按范围过滤） */
	subjects: BangumiPreviewSubject[];
	/** 打开时的已选序列 */
	picks: ImagePick[];
	/** 图片所属系列：`.img` 与图片接口都按它定位 */
	seriesId: string;
	/** 对话框句柄：确认时把有序选择交回调用方 */
	dialog: DialogManager<ImagePick[]>;
	/** 系列目录的绝对路径：`.img/x.jpg` 要拼成绝对路径才能请求图片接口 */
	seriesPath: string;
}>();

const SOURCE_OPTIONS: Array<{ label: string; value: 'bangumi' | 'local' }> = [
	{ label: 'Bangumi', value: 'bangumi' },
	{ label: '已有', value: 'local' },
];

const SIZE_LABEL = { large: '大', common: '中', medium: '小', small: '微' } as const;
const SIZE_OPTIONS = Object.entries(SIZE_LABEL).map(([value, label]) => ({ label, value }));

const source = ref<'bangumi' | 'local'>('bangumi');
const selectedSize = ref<BangumiImageSize>('large');
const localPicks = ref<ImagePick[]>([...props.picks]);
const localFiles = ref<SeriesImageFile[]>([]);
const { loadingLocal, onLoadingLocal, offLoadingLocal } = useVueStatusRef('loadingLocal');

const pickedKeys = computed(() => new Set(localPicks.value.map((pick) => pick.key)));

const hintText = computed(() =>
	source.value === 'bangumi' ? '选中的图会在开始同步时下载入库' : '来自本系列 .img 目录，可直接引用',
);

/** 远程图按当前规格和条目分组；没有这一规格的条目不占位置。 */
const remoteGroups = computed(() =>
	remoteGroupsForSize(props.subjects, selectedSize.value).map(({ subject, picks }) => ({
		subjectId: subject.subjectId,
		label: subject.nameCn || subject.name || `条目 ${subject.subjectId}`,
		picks: picks.map((pick) => ({
			...pick,
			label: SIZE_LABEL[pick.size!],
		})),
	})),
);

/** 批量按钮只作用于当前可见规格，已选其它规格和已有图片不受影响。 */
const currentSizePicks = computed(() => remoteGroups.value.flatMap((group) => group.picks));
const currentSizeSelectedCount = computed(
	() => currentSizePicks.value.filter((pick) => pickedKeys.value.has(pick.key)).length,
);

/** 未全选时补齐当前规格；全选时仅移除当前规格，保留其它尺寸与原封面顺序。 */
function toggleCurrentSize() {
	if (currentSizeSelectedCount.value !== currentSizePicks.value.length) {
		localPicks.value = appendUniqueImagePicks(localPicks.value, currentSizePicks.value);
		return;
	}
	const keys = new Set(currentSizePicks.value.map((pick) => pick.key));
	localPicks.value = localPicks.value.filter((pick) => !keys.has(pick.key));
}

const listRef = useTemplateRef('listRef');
useDraggable(listRef, localPicks, {
	animation: 160,
	ghostClass: 'item-ghost',
});

/** 页脚只保留「取消 / 确定」：选择与排序在面板里即时可见，不需要额外的保存动作 */
props.dialog.setButtons([
	{ key: 'cancel', content: '取消', onClick: () => props.dialog.cancel() },
	{
		key: 'confirm',
		content: '确定',
		type: 'primary',
		onClick: () => props.dialog.confirm([...localPicks.value]),
	},
]);

/** 远程项加入/移除：键相同即同一条目的同一档 */
function toggle(pick: ImagePick) {
	const index = localPicks.value.findIndex((item) => item.key === pick.key);
	if (index >= 0) {
		localPicks.value.splice(index, 1);
	} else {
		localPicks.value.push(pick);
	}
}

function toggleLocal(reference: string) {
	const pick = createLocalPick(reference, imageUrl(reference));
	const index = localPicks.value.findIndex((item) => item.key === pick.key);
	if (index >= 0) {
		localPicks.value.splice(index, 1);
	} else {
		localPicks.value.push(pick);
	}
}

function remove(key: string) {
	const index = localPicks.value.findIndex((item) => item.key === key);
	if (index >= 0) {
		localPicks.value.splice(index, 1);
	}
}

function localKey(reference: string) {
	return localPickKey(reference);
}

function baseName(reference: string) {
	return reference.replace(/^\.img\//, '');
}

/** `.img/x.jpg` → 图片接口地址：引用是 `/` 分隔的，先拆段再交给路径工具 */
function imageUrl(reference: string) {
	return getImageUrl(getSeriesPath(props.seriesPath, ...reference.split('/')));
}

onMounted(async () => {
	onLoadingLocal();
	try {
		localFiles.value = await getSeriesImages(props.seriesId);
	} catch {
		// 读取失败时只留空列表：不影响从 Bangumi 选图
	} finally {
		offLoadingLocal();
	}
});
</script>

<style scoped lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;
@use '@/scss/mixin/text.scss' as text;

:global(.bangumi-image-picker-dialog) {
	max-height: 96dvh;
	min-height: 0;
	display: flex;
	flex-direction: column;
	overflow: hidden;
}

:global(.bangumi-image-picker-dialog .el-dialog__body) {
	display: flex;
	flex: 1;
	min-height: 0;
	overflow: hidden;
}

.image-picker {
	display: flex;
	flex-direction: column;
	flex: 1;
	gap: 12px;
	min-height: 0;
	width: 100%;
}

.pool {
	flex: 1;
	min-height: 0;
}

.size-row {
	display: flex;
	align-items: center;
	gap: 6px;
}
.size-count {
	margin-left: auto;
	white-space: nowrap;
	color: map.get(token.$theme, 'l-6');
	font-size: 0.75rem;
}

.sources {
	display: flex;
	align-items: center;
	gap: 12px;
}

.hint {
	flex: 1;
	min-width: 0;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
	@include text.text(0.75rem, 1.5, map.get(token.$theme, 'l-6'));
}

/** 滚动交给 `el-scrollbar`：这里只留内容侧的内边距，滑块才不会压在缩略图上 */
.pool-body {
	padding-right: 6px;
}

.pool-group + .pool-group {
	margin-top: 12px;
}

.group-label {
	display: flex;
	align-items: center;
	gap: 8px;
	margin: 0 0 6px;
	@include text.text(0.75rem, 1.5, map.get(token.$theme, 'l-7'));
}

.group-size {
	color: map.get(token.$theme, 'l-5');
}

.grid {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
	gap: 8px;
}

.cell {
	position: relative;
	aspect-ratio: 3 / 4;
	overflow: hidden;
	padding: 0;
	border: 1px solid map.get(token.$theme, 'd-1');
	border-radius: 8px;
	background-color: map.get(token.$theme, 'd-5');
	cursor: pointer;
	transition:
		border-color 0.15s ease,
		transform 0.15s ease;

	img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
	}

	&:hover {
		border-color: map.get(token.$theme, 'primary');
	}

	&.picked {
		border-color: map.get(token.$theme, 'primary');
		box-shadow: 0 0 0 1px map.get(token.$theme, 'primary') inset;
	}
}

.cell-tag {
	position: absolute;
	left: 4px;
	bottom: 4px;
	padding: 0 4px;
	border-radius: 4px;
	background-color: rgb(0 0 0 / 55%);
	@include text.text(0.625rem, 1.6, #fff);
}

.cell-check {
	position: absolute;
	top: 5px;
	right: 5px;
	width: 22px;
	height: 22px;
	justify-content: center;
	color: #fff;
	background-color: map.get(token.$theme, 'primary');
	border-radius: 50%;
	box-shadow:
		0 0 0 2px #fff,
		0 2px 8px rgba(0, 0, 0, 0.7);
}

.empty {
	margin: 8px 0;
	@include text.text(0.75rem, 1.6, map.get(token.$theme, 'l-5'));
}

.selected {
	flex: none;
	border-top: 1px solid map.get(token.$theme, 'd-2');
	padding-top: 12px;
}

.selected-head {
	display: flex;
	align-items: baseline;
	gap: 10px;
	margin-bottom: 8px;
}

.selected-title {
	@include text.text(0.8125rem, 1.5, map.get(token.$theme, 'l-8'));
	font-weight: 600;
}

.selected-hint {
	@include text.text(0.6875rem, 1.5, map.get(token.$theme, 'l-5'));
}

.selected-list {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
	min-height: 20px;
}

.selected-item {
	position: relative;
	width: 80px;
	height: 106px;
	border-radius: 6px;
	overflow: hidden;
	background-color: map.get(token.$theme, 'd-5');
	cursor: grab;

	img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
	}
}

.item-ghost {
	opacity: 0.5;
}

.first-tag {
	position: absolute;
	left: 0;
	bottom: 0;
	width: 100%;
	text-align: center;
	background-color: rgb(0 0 0 / 55%);
	@include text.text(0.625rem, 1.6, #fff);
}

.item-remove {
	position: absolute;
	top: 2px;
	right: 2px;
	width: 20px;
	height: 20px;
	padding: 0;
	border: none;
	border-radius: 50%;
	background-color: rgb(0 0 0 / 55%);
	color: #fff;
	line-height: 20px;
	cursor: pointer;
}
</style>
