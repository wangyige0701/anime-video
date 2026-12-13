<template>
	<div class="history">
		<div class="head">
			<h1>历史</h1>
			<span v-if="items.length" class="meta">{{ metaText }}</span>
			<div v-if="items.length" class="head-actions">
				<template v-if="selectStatus.selecting">
					<button type="button" class="link-button" @click="toggleAll(itemIds)">
						{{ allSelected ? '取消全选' : '全选' }}
					</button>
					<button type="button" class="link-button is-danger" :disabled="!count" @click="handleBulkRemove">
						{{ selectStatus.confirming ? `确认删除 ${count} 项？` : '删除' }}
					</button>
					<button type="button" class="link-button" @click="end">完成</button>
				</template>
				<template v-else>
					<button type="button" class="link-button" @click="start">管理</button>
					<button
						type="button"
						class="link-button"
						:class="{ 'is-danger': status.clearing }"
						@click="handleClear"
					>
						{{ clearLabel }}
					</button>
				</template>
			</div>
		</div>

		<SeriesGrid
			:series="items"
			removable
			remove-title="删除这条记录"
			:selectable="selectStatus.selecting"
			:selected-ids="selectedIds"
			@remove="handleRemove"
			@select="toggle"
		/>

		<div v-if="ready && !items.length" class="empty">
			<el-icon :size="30"><Clock /></el-icon>
			<p class="empty-title">还没有浏览记录</p>
			<p class="empty-tip">打开任意一部动画就会记在这里</p>
		</div>
	</div>
</template>

<script setup lang="ts">
import type { Series } from '@/data/series';
import { Series as SeriesModel } from '@/data/series';
import { Clock } from '@element-plus/icons-vue';
import { useLibraryStore } from '@/stores/library';
import { pickSeries } from '@/utils/library';
import { useBulkSelect } from '@/utils/useBulkSelect';

definePage({
	name: 'History',
	meta: {
		title: '历史',
	},
});

/**
 * 浏览历史。
 *
 * 顺序是浏览时间倒序，不可手动调整。记录在详情页加载成功时写入 store，
 * 因此从详情页返回后本页重新挂载拿到的就是最新顺序——不需要轮询或事件监听。
 */
const library = useLibraryStore();
const { ready } = storeToRefs(library);
const items = shallowRef<Series[]>([]);
const { status: selectStatus, selectedIds, count, toggle, toggleAll, start, end, requestRemove } = useBulkSelect();
/** 「清空历史」的二次确认状态：第一次点击只换成确认文案，短时间内不点就复原 */
const status = useVueStatusRef('clearing');
/** 清空确认的回退定时器，页面离开时必须清掉 */
let clearTimer: ReturnType<typeof setTimeout> | undefined;

const itemIds = computed(() => items.value.map((series) => series.id));
const allSelected = computed(() => items.value.length > 0 && count.value === items.value.length);
const clearLabel = computed(() => (status.clearing ? '确认清空？' : '清空历史'));
/** 管理模式只显示已选数量，日常显示总数 */
const metaText = computed(() => (selectStatus.selecting ? `已选 ${count.value} 项` : `共 ${items.value.length} 部`));

onMounted(async () => {
	await library.initialize();
	items.value = await resolveSeries();
});

onScopeDispose(() => {
	if (clearTimer) {
		clearTimeout(clearTimer);
	}
});

async function resolveSeries() {
	const allSeries = await SeriesModel.getAllSeries();
	return pickSeries(
		library.history.map((entry) => entry.seriesId),
		new Map(allSeries.map((series) => [series.id, series])),
	);
}

/** 删除单条记录：不做二次确认，重新打开那部动画就会重新记一条 */
async function handleRemove(seriesId: string) {
	items.value = items.value.filter((series) => series.id !== seriesId);
	await library.removeHistory(seriesId);
	ElMessage.success('已删除这条记录');
}

/** 批量删除：与收藏页同一套两段式确认，点一次只切到确认态 */
async function handleBulkRemove() {
	if (!requestRemove()) {
		return;
	}
	const ids = [...selectedIds.value];
	const removing = new Set(ids);
	items.value = items.value.filter((series) => !removing.has(series.id));
	end();
	await library.removeHistoryMany(ids);
	ElMessage.success(`已删除 ${ids.length} 条记录`);
}

function cancelClearConfirm() {
	if (clearTimer) {
		clearTimeout(clearTimer);
		clearTimer = void 0;
	}
	status.offClearing();
}

/**
 * 两段式清空。
 *
 * 不用弹窗：历史是纯本地数据，一个内联的二次确认就够了，弹窗反而会打断浏览。
 * 确认态 4 秒后自动复原，避免用户点了第一下就走开、下次回来按钮还停在确认态。
 */
function handleClear() {
	if (!status.clearing) {
		status.onClearing();
		clearTimer = setTimeout(() => {
			status.offClearing();
			clearTimer = void 0;
		}, 4000);
		return;
	}
	cancelClearConfirm();
	items.value = [];
	void library.clearHistory();
}
</script>

<style scoped lang="scss">
@use '@/scss/mixin/device.scss' as device;
@use '@/scss/mixin/list-toolbar.scss' as toolbar;
@use '@/scss/mixin/text.scss' as text;
@use 'sass:map';
@use '@/scss/token.scss' as token;

.history {
	display: flex;
	flex: 1;
	flex-direction: column;
	width: 100%;
	padding-bottom: 10px;
}

// 标题行的「管理 / 全选 / 删除 / 完成」按钮，与收藏页共用同一套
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
