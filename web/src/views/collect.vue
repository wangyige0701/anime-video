<template>
	<div class="collect">
		<div class="head">
			<h1>收藏</h1>
			<span v-if="items.length" class="meta">{{ metaText }}</span>
			<div v-if="items.length" class="head-actions">
				<template v-if="selectStatus.selecting">
					<button type="button" class="link-button" @click="toggleAll(itemIds)">
						{{ allSelected ? '取消全选' : '全选' }}
					</button>
					<button type="button" class="link-button is-danger" :disabled="!count" @click="handleBulkRemove">
						{{ selectStatus.confirming ? `确认移除 ${count} 部？` : '移除' }}
					</button>
					<button type="button" class="link-button" @click="end">完成</button>
				</template>
				<button v-else type="button" class="link-button" @click="start">管理</button>
			</div>
		</div>

		<SeriesGrid
			:series="items"
			:sortable="!selectStatus.selecting"
			removable
			remove-title="取消收藏"
			:selectable="selectStatus.selecting"
			:selected-ids="selectedIds"
			@reorder="handleReorder"
			@remove="handleRemove"
			@select="toggle"
		/>

		<div v-if="ready && !items.length" class="empty">
			<el-icon :size="30"><Star /></el-icon>
			<p class="empty-title">还没有收藏</p>
			<p class="empty-tip">在动画详情页点标题旁的星标即可收藏</p>
		</div>
	</div>
</template>

<script setup lang="ts">
import type { Series } from '@/data/series';
import { Series as SeriesModel } from '@/data/series';
import { Star } from '@element-plus/icons-vue';
import { useLibraryStore } from '@/stores/library';
import { useCoarsePointer } from '@/utils/device';
import { pickSeries } from '@/utils/library';
import { useBulkSelect } from '@/utils/useBulkSelect';

definePage({
	name: 'Collect',
	meta: {
		title: '收藏',
	},
});

/**
 * 收藏页。
 *
 * 顺序完全由用户决定：新收藏追加在末尾，之后可以拖动卡片调整。
 * 列表只在本页挂载时按 store 里的 id 顺序解析一次；离开后从详情页收藏或取消，
 * 回来时组件会重新挂载并重新解析，不需要额外的同步机制。
 */
const library = useLibraryStore();
const { ready } = storeToRefs(library);
const items = shallowRef<Series[]>([]);
const coarsePointer = useCoarsePointer();
const { status: selectStatus, selectedIds, count, toggle, toggleAll, start, end, requestRemove } = useBulkSelect();

/** 触屏没有悬停，拖拽要先长按；提示文案跟着交互方式走 */
const sortHint = computed(() => (coarsePointer.value ? '长按卡片拖动调整顺序' : '拖动卡片调整顺序'));

const itemIds = computed(() => items.value.map((series) => series.id));
const allSelected = computed(() => items.value.length > 0 && count.value === items.value.length);
/** 管理模式下计数换成已选数量，用户不用自己数勾了几个 */
const metaText = computed(() =>
	selectStatus.selecting ? `已选 ${count.value} 项` : `共 ${items.value.length} 部 · ${sortHint.value}`,
);

onMounted(async () => {
	await library.initialize();
	items.value = await resolveSeries();
});

async function resolveSeries() {
	const allSeries = await SeriesModel.getAllSeries();
	return pickSeries(library.collectIds, new Map(allSeries.map((series) => [series.id, series])));
}

/**
 * 拖拽结束后的新顺序。
 *
 * 卡片已经在网格里挪好了位置，这里只把顺序写回 store 并保持本页镜像一致；
 * 系列对象直接从当前列表里复用，不再请求数据层。
 */
async function handleReorder(ids: string[]) {
	const byId = new Map(items.value.map((series) => [series.id, series]));
	items.value = pickSeries(ids, byId);
	await library.reorderCollect(ids);
}

/**
 * 移除一部收藏。
 *
 * 先从本地列表里摘掉（卡片立刻消失，不等存储），再写回 store 与存储。
 * 不加二次确认：误删后回到首页或详情页点一下星标就能恢复。
 */
async function handleRemove(seriesId: string) {
	items.value = items.value.filter((series) => series.id !== seriesId);
	await library.removeCollect(seriesId);
	ElMessage.success('已取消收藏');
}

/**
 * 批量移除。
 *
 * 两段式确认由 `useBulkSelect` 负责：第一次点击只切到确认态。
 * 点多部作品的删除不可撤销，先复制 id 再退出管理模式——`end()` 会清空选择。
 */
async function handleBulkRemove() {
	if (!requestRemove()) {
		return;
	}
	const ids = [...selectedIds.value];
	const removing = new Set(ids);
	items.value = items.value.filter((series) => !removing.has(series.id));
	end();
	await library.removeCollectMany(ids);
	ElMessage.success(`已移除 ${ids.length} 部`);
}
</script>

<style scoped lang="scss">
@use '@/scss/mixin/device.scss' as device;
@use '@/scss/mixin/list-toolbar.scss' as toolbar;
@use '@/scss/mixin/text.scss' as text;
@use 'sass:map';
@use '@/scss/token.scss' as token;

.collect {
	display: flex;
	flex: 1;
	flex-direction: column;
	width: 100%;
	padding-bottom: 10px;
}

// 标题行的「管理 / 全选 / 移除 / 完成」按钮，与历史页共用同一套
@include toolbar.toolbar;

.head {
	display: flex;
	flex-wrap: wrap;
	align-items: baseline;
	gap: 4px 10px;
	margin-bottom: 14px;

	h1 {
		margin: 0;

		@include text.text(1.5rem, 1.3, token.$text-color-primary);

		font-weight: 600;
	}

	.meta {
		@include text.text(0.75rem, 1.4, map.get(token.$theme, 'l-6'));
	}
}

.empty {
	display: flex;
	flex: 1;
	flex-direction: column;
	align-items: center;
	justify-content: center;
	gap: 4px;
	min-height: 220px;
	color: map.get(token.$theme, 'l-5');
}

.empty-title {
	margin: 6px 0 0;

	@include text.text(0.9375rem, 1.4, map.get(token.$theme, 'l-7'));
}

.empty-tip {
	margin: 0;

	@include text.text(0.8125rem, 1.4, map.get(token.$theme, 'l-5'));
}

@include device.mobile {
	.head {
		margin-bottom: 10px;

		h1 {
			@include text.text(1.25rem, 1.3);
		}
	}
}
</style>
