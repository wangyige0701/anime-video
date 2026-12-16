<template>
	<aside class="data-panel">
		<header class="panel-head">
			<span class="panel-title">Bangumi 请求数据</span>
			<el-tooltip content="收起请求数据" placement="left" :show-after="300" :hide-after="0" :enterable="false">
				<button class="panel-close" type="button" aria-label="收起请求数据" @click="emit('close')">
					<el-icon><DArrowLeft /></el-icon>
				</button>
			</el-tooltip>
		</header>

		<el-scrollbar class="panel-scroll">
			<p class="panel-tip">
				本次已请求的 Bangumi
				原始数据（只读）：含未选中的候选、跨页重复与失败请求，可对照着写补充说明或调整条目。标记「缓存」的记录沿用此前已取回的数据，本次没有重新请求
				Bangumi；清除会话缓存或刷新页面后会重新请求。
			</p>

			<div v-if="cacheHits > 0" class="cache-row">
				<span class="cache-meta">{{ cacheSummary }}</span>
				<el-tooltip
					:content="cacheClearTip"
					placement="bottom"
					:show-after="300"
					:hide-after="0"
					:enterable="false"
				>
					<span class="cache-action">
						<button type="button" class="cache-clear" @click="clearCache">清除缓存</button>
					</span>
				</el-tooltip>
			</div>

			<section v-if="props.match" class="block">
				<div class="block-head">
					<h4 class="block-title">搜索请求</h4>
					<span class="block-meta">
						{{ searchRequests.length }} 次请求 · 原始 {{ rawRowCount }} 条 · 去重后
						{{ props.match.candidates.length }} 条
					</span>
				</div>
				<dl class="kv">
					<div>
						<dt>关键词</dt>
						<dd>{{ keywordsText }}</dd>
					</div>
					<div>
						<dt>每词页数</dt>
						<dd>{{ props.match.pages ?? '—' }}</dd>
					</div>
				</dl>

				<p v-if="!searchRequests.length" class="note">本次响应没有返回原始搜索记录。</p>
				<div
					v-for="(request, requestIndex) in searchRequests"
					:key="`${request.keyword}:${request.page}:${requestIndex}`"
					class="request"
				>
					<div class="request-head">
						<span class="request-keyword">{{ request.keyword }}</span>
						<span class="request-meta">
							第 {{ request.page }} 页 · offset {{ request.offset }} · total {{ request.total }}
						</span>
						<span v-if="request.cached" class="chip is-cached">缓存</span>
					</div>
					<p v-if="!request.ok" class="request-error">请求失败：{{ request.error || '未知原因' }}</p>
					<p v-else-if="!request.data.length" class="note">本页无数据</p>
					<ul v-else class="rows">
						<li v-for="(subject, rowIndex) in request.data" :key="`${subject.id}:${rowIndex}`" class="row">
							<div class="row-line">
								<span class="row-id">#{{ subject.id }}</span>
								<span v-if="subject.platform" class="chip">{{ subject.platform }}</span>
								<span class="row-main">{{ subject.name_cn || subject.name }}</span>
							</div>
							<div v-if="subjectOrigin(subject) || subjectMeta(subject)" class="row-line row-sub">
								<span v-if="subjectOrigin(subject)" class="row-origin">{{
									subjectOrigin(subject)
								}}</span>
								<span>{{ subjectMeta(subject) }}</span>
							</div>
						</li>
					</ul>
				</div>
			</section>

			<section v-if="props.preview" class="block">
				<div class="block-head">
					<h4 class="block-title">条目详情与剧集</h4>
					<span class="block-meta">{{ subjectCards.length }} 个条目</span>
				</div>

				<p v-if="!subjectCards.length" class="note">本次响应没有返回原始条目请求记录。</p>
				<article v-for="card in subjectCards" :key="card.subjectId" class="subject">
					<header class="subject-head">
						<span class="subject-name">{{ card.name }}</span>
						<span class="row-id">#{{ card.subjectId }}</span>
						<span v-if="card.platform" class="chip">{{ card.platform }}</span>
						<span v-if="card.cached" class="chip is-cached">缓存</span>
						<span v-if="!card.ok" class="request-failed">请求失败</span>
					</header>
					<p v-if="!card.ok" class="request-error">{{ card.error || '未知原因' }}</p>

					<dl v-if="card.hasDetail" class="kv">
						<div>
							<dt>原名</dt>
							<dd>{{ card.originName || card.name }}</dd>
						</div>
						<div>
							<dt>中文名</dt>
							<dd>{{ card.nameCn || '—' }}</dd>
						</div>
						<div>
							<dt>类型</dt>
							<dd>{{ subjectTypeText(card.type) }}</dd>
						</div>
						<div>
							<dt>首播</dt>
							<dd>{{ card.date || '—' }}</dd>
						</div>
						<div>
							<dt>话数</dt>
							<dd>{{ card.counts }}</dd>
						</div>
						<div v-if="card.rating">
							<dt>评分</dt>
							<dd>{{ card.rating }}</dd>
						</div>
						<div v-if="card.collection">
							<dt>收藏</dt>
							<dd>{{ card.collection }}</dd>
						</div>
						<div v-if="card.metaTags.length">
							<dt>元标签</dt>
							<dd>{{ card.metaTags.join(' / ') }}</dd>
						</div>
					</dl>

					<details v-if="card.tags.length" class="subject-more">
						<summary>用户标签 {{ card.tags.length }} 个</summary>
						<p class="subject-more-text">{{ card.tagsText }}</p>
					</details>
					<details v-if="card.images.length" class="subject-more">
						<summary>封面 {{ card.images.length }} 档</summary>
						<dl class="kv kv-wide">
							<div v-for="image in card.images" :key="image[0]">
								<dt>{{ image[0] }}</dt>
								<dd class="url">{{ image[1] }}</dd>
							</div>
						</dl>
					</details>
					<p v-if="card.summary" class="subject-summary">{{ card.summary }}</p>

					<details v-if="card.episodes.length" class="subject-episodes" open>
						<summary>原始剧集 {{ card.episodes.length }} 条</summary>
						<ul class="rows">
							<li v-for="episode in card.episodes" :key="episode.id" class="row">
								<div class="row-line">
									<span class="row-sort">{{ episode.sort }}</span>
									<span class="row-type" :class="episodeTypeClass(episode.type)">
										{{ episodeTypeLabel(episode.type) }}
									</span>
									<span class="row-main">{{ episodeTitle(episode) }}</span>
								</div>
								<div v-if="episodeOrigin(episode) || episodeMeta(episode)" class="row-line row-sub">
									<span v-if="episodeOrigin(episode)" class="row-origin">{{
										episodeOrigin(episode)
									}}</span>
									<span>{{ episodeMeta(episode) }}</span>
								</div>
							</li>
						</ul>
					</details>
					<p v-else-if="card.ok" class="note">该条目的剧集响应为空</p>
				</article>
			</section>

			<p v-if="!props.match && !props.preview" class="empty">
				还没有发起请求；开始匹配后，这里会列出所有搜索请求、条目详情与原始剧集。
			</p>
		</el-scrollbar>
	</aside>
</template>

<script setup lang="ts">
import type {
	BangumiMatchResult,
	BangumiPreviewResult,
	BangumiRawEpisode,
	BangumiRawSubject,
	BangumiSubjectRequest,
} from '@/@types/bangumi-sync';
import {
	bangumiRequestCacheStats,
	clearBangumiRequestCache,
	countSearchCacheHits,
	countSubjectCacheHits,
} from '@/utils/bangumiRequestCache';
import { DArrowLeft } from '@element-plus/icons-vue';

/**
 * Bangumi 请求数据面板。
 *
 * 展示**所有已发出的 Bangumi 请求**的原始响应（只读）：每个关键词每一页的搜索行（未去重、
 * 未过滤、含失败请求），以及每个被请求条目的详情与全部原始剧集。不按当前勾选或对齐结果裁剪，
 * 用户可据此检查模型拿到了什么、为什么某个归属不对。
 * 面板挂在同步对话框内部的右侧列，与主流程同级并排；头部固定，仅内容区滚动。
 * 滚动区占满列的剩余高度（`flex: 1 1 auto; min-height: 0`），高度由父级（stretch 到与
 * 主流程等高）给出，不再写死 `max-height` 公式，底边与主流程对齐不留空档。
 */
const props = defineProps<{
	match: BangumiMatchResult | null;
	preview: BangumiPreviewResult | null;
}>();

const emit = defineEmits<{
	(e: 'close'): void;
}>();

const searchRequests = computed(() => props.match?.searchRequests ?? []);
const rawRowCount = computed(() => searchRequests.value.reduce((sum, request) => sum + request.data.length, 0));
const keywordsText = computed(() => props.match?.keywords?.join('、') || '—');

// 清除入口只在本面板展示的请求能实际命中至少一项缓存时出现（分页请求命中任意一页即可）；
// 读 revision 是为了在缓存被写入 / 淘汰 / 清空后重新计算只读命中数
const searchCacheHits = computed(() => {
	void bangumiRequestCacheStats.revision;
	const match = props.match;
	if (!match) {
		return 0;
	}
	const keywords = match.keywords?.length
		? match.keywords
		: [...new Set(match.searchRequests.map((request) => request.keyword))];
	return countSearchCacheHits(keywords, match.pages);
});
const subjectCacheHits = computed(() => {
	void bangumiRequestCacheStats.revision;
	const preview = props.preview;
	if (!preview) {
		return 0;
	}
	return countSubjectCacheHits(preview.subjectRequests.map((request) => request.subjectId));
});
const cacheHits = computed(() => searchCacheHits.value + subjectCacheHits.value);
const cacheSummary = computed(() => {
	const parts: string[] = [];
	if (searchCacheHits.value) {
		parts.push(`搜索 ${searchCacheHits.value} 页`);
	}
	if (subjectCacheHits.value) {
		parts.push(`条目 ${subjectCacheHits.value} 个`);
	}
	return `本次请求可命中缓存：${parts.join(' · ')}`;
});
const cacheClearTip = computed(
	() =>
		`清空当前页面的 Bangumi 会话缓存（共搜索 ${bangumiRequestCacheStats.searchPages} 页 · 条目 ${bangumiRequestCacheStats.subjects} 个），之后重新匹配 / 重新对齐会重新请求`,
);

function clearCache() {
	clearBangumiRequestCache();
}

const SUBJECT_TYPE_LABELS: Record<number, string> = {
	1: '书籍',
	2: '动画',
	3: '音乐',
	4: '游戏',
	6: '三次元',
};

const EPISODE_TYPE_LABELS: Record<number, string> = {
	0: '本篇',
	1: '特别篇',
	2: 'OP',
	3: 'ED',
	4: 'PV',
	5: 'MAD',
	6: '其他',
};

const COLLECTION_LABELS: Record<string, string> = {
	wish: '想看',
	collect: '看过',
	doing: '在看',
	on_hold: '搁置',
	dropped: '抛弃',
	completed: '看完',
};

/** 搜索行：中文名存在且与原名不同时展示原名，避免重复 */
function subjectOrigin(subject: BangumiRawSubject) {
	return subject.name_cn && subject.name && subject.name_cn !== subject.name ? subject.name : '';
}

function subjectMeta(subject: BangumiRawSubject) {
	return [subject.date, subject.eps ? `${subject.eps} 话` : ''].filter(Boolean).join(' · ');
}

function subjectTypeText(type: number | null) {
	if (type === null) {
		return '—';
	}
	const label = SUBJECT_TYPE_LABELS[type];
	return label ? `${type}（${label}）` : String(type);
}

function ratingText(detail: BangumiRawSubject) {
	const rating = detail.rating;
	if (!rating) {
		return '';
	}
	const score = rating.score ?? '—';
	return rating.total ? `${score}（${rating.total} 人）` : String(score);
}

function collectionText(detail: BangumiRawSubject) {
	const entries = Object.entries(detail.collection ?? {}).filter(([, value]) => typeof value === 'number' && value);
	if (!entries.length) {
		return '';
	}
	return entries.map(([key, value]) => `${COLLECTION_LABELS[key] ?? key} ${value}`).join(' · ');
}

function countsText(detail: BangumiRawSubject) {
	return [detail.eps ? `本篇 ${detail.eps}` : '', detail.total_episodes ? `总 ${detail.total_episodes}` : '']
		.filter(Boolean)
		.join(' · ');
}

function tagsText(detail: BangumiRawSubject) {
	return (detail.tags ?? []).map((tag) => `${tag.name} (${tag.count})`).join(' / ');
}

function imageEntries(detail: BangumiRawSubject): Array<[string, string]> {
	return Object.entries(detail.images ?? {}).filter(
		(entry): entry is [string, string] => typeof entry[1] === 'string' && Boolean(entry[1]),
	);
}

function episodeTypeLabel(type: number) {
	return EPISODE_TYPE_LABELS[type] ?? `类型 ${type}`;
}

function episodeTypeClass(type: number) {
	if (type === 1) {
		return 'is-special';
	}
	if (type >= 2) {
		return 'is-extra';
	}
	return '';
}

function episodeTitle(episode: BangumiRawEpisode) {
	return episode.name_cn || episode.name || '(无标题)';
}

function episodeOrigin(episode: BangumiRawEpisode) {
	return episode.name_cn && episode.name && episode.name_cn !== episode.name ? episode.name : '';
}

/** 原始剧集行里不常用的字段（id / ep / 时长）放在第二行，避免窄列里挤成一团 */
function episodeMeta(episode: BangumiRawEpisode) {
	return [`#${episode.id}`, `ep ${episode.ep ?? '—'}`, episode.airdate || '', episode.duration || '']
		.filter(Boolean)
		.join(' · ');
}

/** 把原始请求整理成卡片视图：详情可能为 null（请求失败），统一在脚本里处理空值 */
const subjectCards = computed(() =>
	(props.preview?.subjectRequests ?? []).map((request: BangumiSubjectRequest) => {
		const detail = request.detail;
		return {
			subjectId: request.subjectId,
			ok: request.ok,
			cached: Boolean(request.cached),
			error: request.error ?? '',
			hasDetail: Boolean(detail),
			name: detail?.name_cn || detail?.name || `#${request.subjectId}`,
			nameCn: detail?.name_cn ?? '',
			originName: detail?.name ?? '',
			platform: detail?.platform ?? '',
			type: detail?.type ?? null,
			date: detail?.date ?? '',
			counts: detail ? countsText(detail) || '—' : '—',
			rating: detail ? ratingText(detail) : '',
			collection: detail ? collectionText(detail) : '',
			metaTags: detail?.meta_tags ?? [],
			tags: detail?.tags ?? [],
			tagsText: detail ? tagsText(detail) : '',
			images: detail ? imageEntries(detail) : [],
			summary: detail?.summary ?? '',
			episodes: request.episodes,
		};
	}),
);
</script>

<style scoped lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;
@use '@/scss/mixin/text.scss' as text;

/**
 * 请求数据面板：头部固定，只有 `el-scrollbar` 内容区滚动。
 *
 * 用 `el-scrollbar` 而不是 `overflow-y: auto`：原生滚动条不受主题控制，
 * Windows 上是带箭头的灰轨道。面板自身高度由 `SyncDialog` 的 `.sync-inspector`
 * 决定（桌面绝对定位填满与主流程等高的右列，窄屏给固定高度），故这里不写
 * `max-height`：滚动区用 flex 吃掉头部之外的全部高度，内容不足时容器也撑到底。
 */
.data-panel {
	display: flex;
	flex-direction: column;
	flex: 1 1 auto;
	min-height: 0;
	height: 100%;
}

.panel-head {
	display: flex;
	flex: none;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	padding-bottom: 8px;
}

.panel-title {
	font-weight: 600;
	@include text.text(0.8125rem, 1.5, map.get(token.$theme, 'l-9'));
}

.panel-close {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	flex: none;
	width: 24px;
	height: 24px;
	padding: 0;
	border: 0;
	border-radius: 6px;
	background: none;
	color: map.get(token.$theme, 'l-6');
	font-size: 0.875rem;
	cursor: pointer;

	&:hover,
	&:focus-visible {
		background-color: map.get(token.$theme, 'd-3');
		color: map.get(token.$theme, 'l-9');
		outline: none;
	}
}

.panel-scroll {
	flex: 1 1 auto;
	min-height: 0;

	/* 滚动条是 6px 覆盖层，内容贴右会让出 8px，避免最后几个字被压住 */
	:deep(.el-scrollbar__view) {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding-right: 8px;
	}
}

.panel-tip {
	margin: 0;
	@include text.text(0.6875rem, 1.5, map.get(token.$theme, 'l-5'));
}

.cache-row {
	display: flex;
	flex: none;
	align-items: center;
	justify-content: space-between;
	flex-wrap: wrap;
	gap: 4px 8px;
}

.cache-meta {
	@include text.text(0.625rem, 1.5, map.get(token.$theme, 'l-5'));
	font-variant-numeric: tabular-nums;
}

.cache-action {
	display: inline-flex;
	flex: none;
}

.cache-clear {
	padding: 0;
	border: 0;
	background: none;
	color: map.get(token.$theme, 'primary');
	font-size: 0.625rem;
	line-height: 1.5;
	cursor: pointer;

	&:hover,
	&:focus-visible {
		color: map.get(token.$theme, 'l-9');
		text-decoration: underline;
		outline: none;
	}
}

.block {
	display: flex;
	flex: none;
	flex-direction: column;
	gap: 8px;
	padding: 10px;
	border-radius: 8px;
	background-color: map.get(token.$theme, 'd-4');
}

.block-head {
	display: flex;
	align-items: baseline;
	justify-content: space-between;
	flex-wrap: wrap;
	gap: 4px 8px;
}

.block-title {
	margin: 0;
	font-weight: 600;
	@include text.text(0.75rem, 1.5, map.get(token.$theme, 'l-8'));
}

.block-meta {
	@include text.text(0.625rem, 1.5, map.get(token.$theme, 'l-5'));
	font-variant-numeric: tabular-nums;
}

.kv {
	display: flex;
	flex-direction: column;
	gap: 3px;
	margin: 0;

	> div {
		display: flex;
		align-items: baseline;
		gap: 8px;
	}

	dt {
		flex: none;
		width: 4.5em;
		@include text.text(0.6875rem, 1.5, map.get(token.$theme, 'l-5'));
	}

	dd {
		margin: 0;
		min-width: 0;
		@include text.text(0.6875rem, 1.5, map.get(token.$theme, 'l-7'));
		word-break: break-word;
	}
}

.kv-wide dt {
	width: 3.5em;
}

.url {
	word-break: break-all;
	color: map.get(token.$theme, 'l-6');
}

.request {
	display: flex;
	flex-direction: column;
	gap: 4px;
	padding-top: 8px;
	border-top: 1px solid map.get(token.$theme, 'd-2');
}

.request-head {
	display: flex;
	align-items: baseline;
	flex-wrap: wrap;
	gap: 4px 8px;
}

.request-keyword {
	min-width: 0;
	color: map.get(token.$theme, 'l-8');
	font-size: 0.6875rem;
	font-weight: 600;
	line-height: 1.5;
	word-break: break-word;
}

.request-meta {
	@include text.text(0.625rem, 1.5, map.get(token.$theme, 'l-5'));
	font-variant-numeric: tabular-nums;
}

.request-error {
	margin: 0;
	padding: 4px 6px;
	border-radius: 4px;
	background-color: rgba(232, 178, 104, 0.12);
	@include text.text(0.6875rem, 1.5, #e8b268);
	word-break: break-word;
}

.request-failed {
	flex: none;
	padding: 0 5px;
	border-radius: 4px;
	background-color: rgba(232, 178, 104, 0.12);
	color: #e8b268;
	font-size: 0.625rem;
	line-height: 1.5;
	white-space: nowrap;
}

.note {
	margin: 0;
	@include text.text(0.6875rem, 1.5, map.get(token.$theme, 'l-5'));
}

.rows {
	display: flex;
	flex-direction: column;
	gap: 4px;
	margin: 0;
	padding: 0;
	list-style: none;
}

.row {
	display: flex;
	flex-direction: column;
	gap: 1px;
	padding: 4px 6px;
	border-radius: 5px;
	background-color: map.get(token.$theme, 'd-3');

	&:hover {
		background-color: map.get(token.$theme, 'l-1');
	}
}

.row-line {
	display: flex;
	align-items: baseline;
	gap: 6px;
	min-width: 0;
}

.row-sub {
	flex-wrap: wrap;
	gap: 2px 8px;
	@include text.text(0.625rem, 1.45, map.get(token.$theme, 'l-5'));
	font-variant-numeric: tabular-nums;
}

.row-id,
.row-sort {
	flex: none;
	color: map.get(token.$theme, 'l-5');
	font-size: 0.625rem;
	font-variant-numeric: tabular-nums;
}

.row-sort {
	min-width: 1.8em;
	text-align: right;
}

.row-main {
	flex: 1 1 auto;
	min-width: 0;
	color: map.get(token.$theme, 'l-8');
	font-size: 0.6875rem;
	line-height: 1.45;
	word-break: break-word;
}

.row-origin {
	color: map.get(token.$theme, 'l-5');
	word-break: break-word;
}

.chip {
	flex: none;
	max-width: 7em;
	padding: 0 4px;
	border: 1px solid map.get(token.$theme, 'l-3');
	border-radius: 4px;
	color: map.get(token.$theme, 'l-6');
	font-size: 0.625rem;
	line-height: 1.5;
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;

	&.is-cached {
		border-style: dashed;
		color: map.get(token.$theme, 'l-7');
	}
}

.row-type {
	flex: none;
	padding: 0 4px;
	border: 1px solid map.get(token.$theme, 'l-3');
	border-radius: 4px;
	color: map.get(token.$theme, 'l-6');
	font-size: 0.625rem;
	line-height: 1.5;
	white-space: nowrap;

	&.is-special {
		border-color: rgba(232, 178, 104, 0.45);
		background-color: rgba(232, 178, 104, 0.12);
		color: #e8b268;
	}

	&.is-extra {
		color: map.get(token.$theme, 'l-5');
	}
}

.subject {
	display: flex;
	flex-direction: column;
	gap: 5px;
	padding-top: 10px;
	border-top: 1px solid map.get(token.$theme, 'd-2');

	&:first-of-type {
		padding-top: 0;
		border-top: 0;
	}
}

.subject-head {
	display: flex;
	align-items: baseline;
	flex-wrap: wrap;
	gap: 4px 6px;
}

.subject-name {
	min-width: 0;
	color: map.get(token.$theme, 'l-9');
	font-size: 0.75rem;
	font-weight: 600;
	line-height: 1.45;
	word-break: break-word;
}

.subject-more {
	margin-top: 1px;

	summary {
		cursor: pointer;
		color: map.get(token.$theme, 'l-6');
		font-size: 0.6875rem;
		line-height: 1.6;
		user-select: none;

		&:hover {
			color: map.get(token.$theme, 'l-8');
		}
	}
}

.subject-more-text {
	margin: 4px 0 0;
	@include text.text(0.6875rem, 1.55, map.get(token.$theme, 'l-6'));
	word-break: break-word;
}

.subject-summary {
	margin: 0;
	white-space: pre-wrap;
	@include text.text(0.6875rem, 1.55, map.get(token.$theme, 'l-6'));
	word-break: break-word;
}

.subject-episodes {
	margin-top: 2px;

	summary {
		cursor: pointer;
		color: map.get(token.$theme, 'l-6');
		font-size: 0.6875rem;
		line-height: 1.6;
		user-select: none;

		&:hover {
			color: map.get(token.$theme, 'l-8');
		}
	}

	.rows {
		margin-top: 4px;
	}
}

.empty {
	flex: none;
	margin: 0;
	padding: 12px;
	border-radius: 8px;
	background-color: map.get(token.$theme, 'd-4');
	@include text.text(0.75rem, 1.6, map.get(token.$theme, 'l-6'));
}
</style>
