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
			<el-button type="primary" :loading="loading" @click="search">搜索</el-button>
		</div>

		<p class="hint">目标季：{{ props.seasonTitle }}。站点一次最多返回 100 条，换个关键词才能看到更多。</p>
		<p v-if="lastSourceText" class="hint last-source">上次来源：{{ lastSourceText }}</p>

		<p v-if="error" class="error">{{ error }}</p>

		<div v-loading="loading" class="result">
			<section v-for="group in groups" :key="group.key" class="group">
				<header class="group-head">
					<span class="group-name">{{ group.name }}</span>
					<span class="group-count">{{ group.items.length }} 条</span>
				</header>
				<ul class="items">
					<li v-for="item in group.items" :key="item.hash" class="item">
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
						</div>
					</li>
				</ul>
			</section>

			<el-empty v-if="searched && !loading && !items.length" description="没有搜到资源，换个关键词试试" />
		</div>

		<footer class="actions">
			<el-button @click="props.dialog.cancel()">关闭</el-button>
		</footer>
	</div>
</template>

<script setup lang="ts">
import type { SourceItem, SourceResolved } from '@/api/source';
import { resolveSource, searchSeasonSource } from '@/api/source';
import type { DialogManager } from '@/utils/dialog';
import { copyText } from '@/utils/clipboard';
import { getApiErrorMessage } from '@/utils/apiError';
import { formatEpisodeLabel, formatSourceSize, formatSourceTime, groupSourceItems } from '@/utils/sourceList';
import { readLastSource, writeLastSource, type LastSourceRecord } from '@/utils/lastSource';

const props = defineProps<{
	dialog: DialogManager<void>;
	seasonId: string;
	seasonTitle: string;
	/** 字幕组记录按系列存：同一部动画的不同季通常追同一个组 */
	seriesId: string;
}>();

const keyword = ref(props.seasonTitle);
const loading = ref(false);
const searched = ref(false);
const error = ref('');
const items = ref<SourceItem[]>([]);
const busyHash = ref('');
const busyAction = ref<'copy' | 'open' | ''>('');
const lastSource = ref<LastSourceRecord | null>(null);

const groups = computed(() => groupSourceItems(items.value));
const lastSourceText = computed(() => {
	const record = lastSource.value;
	if (!record) {
		return '';
	}
	return record.groupName || (record.publishGroupId ? `#${record.publishGroupId}` : '');
});

onMounted(() => {
	// 打开就按季标题搜一次：多数场景是「给这一季找刚更新的那集」，不该再点一次搜索
	void search();
	void loadLastSource();
});

async function loadLastSource() {
	lastSource.value = await readLastSource(props.seriesId).catch(() => null);
}

async function search() {
	if (loading.value) {
		return;
	}
	loading.value = true;
	error.value = '';
	try {
		const result = await searchSeasonSource(props.seasonId, keyword.value.trim() || undefined);
		items.value = result.items;
		searched.value = true;
	} catch (caught) {
		items.value = [];
		error.value = describeError(caught, '搜索失败，请稍后重试');
	} finally {
		loading.value = false;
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
	// 交给系统协议处理器：服务端不 spawn 迅雷，前端也不假定装了哪个客户端
	const anchor = document.createElement('a');
	anchor.href = resolved.magnet;
	anchor.rel = 'noopener';
	anchor.click();
}

/**
 * 解析磁力并记录字幕组。
 *
 * 同一条资源在 10 分钟内重复点不会重复抓页（服务端缓存）；
 * 取不到 `publishGroup` 时用列表阶段的标题前缀兜底，`publishGroupId` 留空。
 */
async function resolveItem(item: SourceItem, action: 'copy' | 'open') {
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
	const groupName = resolved.publishGroup?.name || item.groupName || '';
	if (!groupName && !resolved.publishGroup) {
		return;
	}
	await writeLastSource(props.seriesId, {
		publishGroupId: resolved.publishGroup ? String(resolved.publishGroup.id) : '',
		groupName,
		providerId: 'mikan',
		baseUrl: '',
	}).catch(() => undefined);
	await loadLastSource();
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

.hint {
	margin: 0;

	@include text.text(0.75rem, 1.5, map.get(token.$theme, 'l-6'));

	&.last-source {
		color: map.get(token.$theme, 'l-8');
	}
}

.error {
	margin: 0;

	@include text.text(0.8125rem, 1.5, var(--el-color-danger));
}

.result {
	display: flex;
	flex-direction: column;
	gap: 14px;
	flex: 1 1 auto;
	min-height: 0;
	overflow-y: auto;
	padding-right: 8px;
}

.group {
	display: flex;
	flex-direction: column;
	gap: 6px;
}

.group-head {
	display: flex;
	align-items: baseline;
	gap: 8px;

	.group-name {
		@include text.text(0.875rem, 1.5, token.$text-color-primary);

		font-weight: 600;
	}

	.group-count {
		@include text.text(0.75rem, 1.5, map.get(token.$theme, 'l-6'));
	}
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
	justify-content: flex-end;
	flex: 0 0 auto;
	padding-top: 4px;
}
</style>
