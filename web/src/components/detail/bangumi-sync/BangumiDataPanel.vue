<template>
	<aside class="data-panel">
		<header class="panel-head">
			<span class="panel-title">Bangumi 请求数据</span>
			<button class="panel-close" type="button" title="收起" aria-label="收起请求数据" @click="emit('close')">
				×
			</button>
		</header>
		<p class="panel-tip">已取回的原始数据（只读）：可对照着写补充说明或调整条目。</p>

		<section v-if="props.match" class="block">
			<h4 class="block-title">匹配请求</h4>
			<dl class="kv">
				<div>
					<dt>关键词</dt>
					<dd>{{ keywordsText }}</dd>
				</div>
				<div>
					<dt>每词页数</dt>
					<dd>{{ props.match.pages ?? '—' }}</dd>
				</div>
				<div>
					<dt>候选条目</dt>
					<dd>{{ candidates.length }} 条</dd>
				</div>
			</dl>
			<ul v-if="candidates.length" class="rows">
				<li v-for="candidate in candidates" :key="candidate.id" class="row">
					<span class="row-id">{{ candidate.id }}</span>
					<span v-if="candidate.platform" class="row-platform">{{ candidate.platform }}</span>
					<span class="row-main">
						{{ candidate.nameCn || candidate.name }}
						<em v-if="candidate.nameCn && candidate.name && candidate.nameCn !== candidate.name">
							{{ candidate.name }}
						</em>
					</span>
					<span class="row-meta">{{ candidateMeta(candidate) }}</span>
				</li>
			</ul>
		</section>

		<section v-if="props.preview" class="block">
			<h4 class="block-title">条目详情与剧集</h4>
			<article v-for="subject in props.preview.subjects" :key="subject.subjectId" class="subject">
				<header class="subject-head">
					<span class="subject-name">{{ subject.nameCn || subject.name }}</span>
					<span class="subject-id">#{{ subject.subjectId }}</span>
					<span v-if="subject.platform" class="subject-platform">{{ subject.platform }}</span>
				</header>
				<p v-if="subject.name && subject.nameCn && subject.nameCn !== subject.name" class="subject-origin">
					{{ subject.name }}
				</p>
				<p v-if="subjectMeta(subject)" class="subject-meta">{{ subjectMeta(subject) }}</p>
				<p v-if="subject.metaTags?.length" class="subject-tags">
					<span class="field-label">元标签</span>{{ subject.metaTags.join(' / ') }}
				</p>
				<details v-if="subject.tags?.length" class="subject-tags subject-user-tags">
					<summary>用户标签 {{ subject.tags.length }} 个</summary>
					<p class="subject-tags-text">{{ subjectTagsText(subject) }}</p>
				</details>
				<p v-if="subject.summary" class="subject-summary">{{ subject.summary }}</p>
				<details v-if="subject.episodes?.length" class="subject-episodes" open>
					<summary>原始剧集 {{ subject.episodes.length }} 条</summary>
					<ul class="rows">
						<li v-for="episode in subject.episodes" :key="episode.id" class="row">
							<span class="row-sort">{{ episode.sort }}</span>
							<span class="row-type" :class="episodeTypeClass(episode.type)">{{
								episodeTypeLabel(episode.type)
							}}</span>
							<span class="row-main">{{ episodeTitle(episode) }}</span>
							<span class="row-meta">{{ episode.airdate }}</span>
						</li>
					</ul>
				</details>
			</article>
		</section>

		<p v-if="!props.match && !props.preview" class="empty">
			还没有发起请求；开始匹配后，这里会显示 Bangumi 返回的候选、条目详情与原始剧集。
		</p>
	</aside>
</template>

<script setup lang="ts">
import type {
	BangumiCandidate,
	BangumiMatchResult,
	BangumiPreviewResult,
	BangumiPreviewSubject,
	BangumiPreviewSubjectEpisode,
} from '@/@types/bangumi-sync';

/**
 * Bangumi 请求数据面板。
 *
 * 展示匹配请求的检索条件与候选、预览请求拉回的条目详情与原始剧集行，
 * 给用户对照着写补充说明。只读，不参与流程状态，也不改任何数据。
 * 面板挂在同步对话框内部的右侧列，与主流程同级并排，不遮挡主内容。
 */
const props = defineProps<{
	match: BangumiMatchResult | null;
	preview: BangumiPreviewResult | null;
}>();

const emit = defineEmits<{
	(e: 'close'): void;
}>();

const candidates = computed<BangumiCandidate[]>(() => props.match?.candidates ?? []);
const keywordsText = computed(() => props.match?.keywords?.join('、') || '—');

function candidateMeta(candidate: BangumiCandidate) {
	return [candidate.date, candidate.eps ? `${candidate.eps} 话` : ''].filter(Boolean).join(' · ');
}

function subjectMeta(subject: BangumiPreviewSubject) {
	return [
		subject.date,
		// 上游缺字段时服务端补 0：0 话没有展示意义，按「未提供」处理
		subject.eps ? `本篇 ${subject.eps} 话` : '',
		subject.totalEpisodes ? `总 ${subject.totalEpisodes} 话` : '',
	]
		.filter(Boolean)
		.join(' · ');
}

/** 接口 tags 按热度排序，原样列出名称与计数，默认折叠避免面板被长标签淹没 */
function subjectTagsText(subject: BangumiPreviewSubject) {
	return (subject.tags ?? []).map((tag) => `${tag.name} (${tag.count})`).join(' / ');
}

const EPISODE_TYPE_LABELS: Record<number, string> = {
	0: '本篇',
	1: '特别篇',
	2: 'OP',
	3: 'ED',
	4: 'PV',
	5: 'MAD',
	6: '其他',
};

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

function episodeTitle(episode: BangumiPreviewSubjectEpisode) {
	return episode.nameCn || episode.name || '(无标题)';
}
</script>

<style scoped lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;
@use '@/scss/mixin/text.scss' as text;

.data-panel {
	display: flex;
	flex: 1 1 auto;
	flex-direction: column;
	gap: 12px;
	min-height: 0;
	overflow-y: auto;
	padding-right: 2px;
	scrollbar-width: thin;
}

.panel-head {
	display: flex;
	flex: none;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
}

.panel-title {
	font-weight: 600;
	@include text.text(0.8125rem, 1.5, map.get(token.$theme, 'l-9'));
}

.panel-close {
	flex-shrink: 0;
	width: 22px;
	height: 22px;
	padding: 0;
	border: 0;
	border-radius: 6px;
	background: none;
	color: map.get(token.$theme, 'l-6');
	font-size: 1rem;
	line-height: 1;
	cursor: pointer;

	&:hover {
		background-color: map.get(token.$theme, 'd-3');
		color: map.get(token.$theme, 'l-9');
	}
}

.panel-tip {
	flex: none;
	margin: -4px 0 0;
	@include text.text(0.6875rem, 1.5, map.get(token.$theme, 'l-5'));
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

.block-title {
	margin: 0;
	font-weight: 600;
	@include text.text(0.75rem, 1.5, map.get(token.$theme, 'l-8'));
}

.kv {
	display: flex;
	flex-direction: column;
	gap: 4px;
	margin: 0;

	> div {
		display: flex;
		align-items: baseline;
		gap: 8px;
	}

	dt {
		flex-shrink: 0;
		width: 4.5em;
		@include text.text(0.6875rem, 1.5, map.get(token.$theme, 'l-6'));
	}

	dd {
		margin: 0;
		@include text.text(0.75rem, 1.5, map.get(token.$theme, 'l-8'));
		word-break: break-word;
	}
}

.rows {
	display: flex;
	flex-direction: column;
	gap: 2px;
	margin: 0;
	padding: 0;
	list-style: none;
}

.row {
	display: flex;
	align-items: baseline;
	gap: 6px;
	padding: 3px 5px;
	border-radius: 5px;
	@include text.text(0.6875rem, 1.45, map.get(token.$theme, 'l-7'));

	&:hover {
		background-color: map.get(token.$theme, 'd-3');
	}
}

.row-id,
.row-sort {
	flex-shrink: 0;
	min-width: 1.8em;
	color: map.get(token.$theme, 'l-5');
	font-variant-numeric: tabular-nums;
}

.row-sort {
	text-align: right;
}

.row-platform {
	flex-shrink: 0;
	padding: 0 4px;
	border: 1px solid map.get(token.$theme, 'l-3');
	border-radius: 4px;
	color: map.get(token.$theme, 'l-6');
	font-size: 0.625rem;
	line-height: 1.5;
	white-space: nowrap;
}

.row-main {
	flex: 1 1 auto;
	min-width: 0;
	color: map.get(token.$theme, 'l-8');
	word-break: break-word;

	em {
		margin-left: 4px;
		color: map.get(token.$theme, 'l-5');
		font-style: normal;
	}
}

.row-meta {
	flex-shrink: 0;
	color: map.get(token.$theme, 'l-5');
	font-variant-numeric: tabular-nums;
	white-space: nowrap;
}

.row-type {
	flex-shrink: 0;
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
	gap: 4px;
	padding-top: 8px;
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
	gap: 6px;
}

.subject-name {
	font-weight: 600;
	@include text.text(0.75rem, 1.5, map.get(token.$theme, 'l-9'));
}

.subject-id {
	color: map.get(token.$theme, 'l-5');
	font-size: 0.6875rem;
	font-variant-numeric: tabular-nums;
}

.subject-platform {
	padding: 0 5px;
	border: 1px solid map.get(token.$theme, 'l-3');
	border-radius: 4px;
	color: map.get(token.$theme, 'l-7');
	font-size: 0.625rem;
	line-height: 1.5;
}

.subject-origin {
	margin: 0;
	@include text.text(0.6875rem, 1.4, map.get(token.$theme, 'l-5'));
	word-break: break-word;
}

.subject-meta {
	margin: 0;
	@include text.text(0.6875rem, 1.5, map.get(token.$theme, 'l-6'));
}

.subject-tags,
.subject-summary {
	margin: 0;
	@include text.text(0.6875rem, 1.5, map.get(token.$theme, 'l-6'));
	word-break: break-word;
}

.subject-user-tags {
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

.subject-tags-text {
	margin: 4px 0 0;
	@include text.text(0.6875rem, 1.55, map.get(token.$theme, 'l-6'));
	word-break: break-word;
}

.subject-summary {
	white-space: pre-wrap;
}

.field-label {
	margin-right: 5px;
	color: map.get(token.$theme, 'l-5');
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
