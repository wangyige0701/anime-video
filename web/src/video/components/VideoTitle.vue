<template>
	<div class="video-title-container" :class="{ system: !!systemInfo }">
		<div class="system-info" v-if="systemInfo">
			<div class="info cpu">
				<span class="label">CPU</span>
				<span>{{ formatPercentage(systemInfo.cpu.usagePercentage) }}</span>
			</div>
			<div class="info memory">
				<span class="label">内存</span>
				<span>{{ formatPercentage(systemInfo.memory.usagePercentage) }}</span>
			</div>
		</div>
		<span v-if="playerStore.seriesTitle" class="title">{{ playerStore.seriesTitle }}</span>
		<!--
			季与集标题都用斜杠分段（「XX / 第二季」「第 3 话 / 某事件」），原来两边同样的字号
			加一个 `/` 分隔，整行读起来像一串同级文本，分不清哪段是季、哪段是集。
			现在靠**样式**区分：季是描边胶囊、集是加粗正文，中间用一条竖线而不是斜杠。
		-->
		<div v-if="playerStore.seasonTitle || playerStore.episodeTitle" class="episode-line">
			<span v-if="playerStore.seasonTitle" class="season">{{ playerStore.seasonTitle }}</span>
			<span v-if="playerStore.seasonTitle && playerStore.episodeTitle" class="divider" aria-hidden="true"></span>
			<span v-if="playerStore.episodeTitle" class="episode">{{ playerStore.episodeTitle }}</span>
			<!-- 集类型标记必须标在标题区：正片与特别篇/OVA 的编号常常重号，只看集号分不清在放哪一个 -->
			<span v-if="kindLabel" class="kind-tag">{{ kindLabel }}</span>
		</div>
	</div>
</template>

<script setup lang="ts">
import { usePlayerStore } from '@/stores/player';
import { useSystemStore } from '@/stores/system';
import { formatPercentage } from '@/utils/format';
import { episodeKindLabel } from '~shared/episode-kind';

const playerStore = usePlayerStore();
const { systemInfo } = storeToRefs(useSystemStore());

/** 正片无标记返回空串；特别篇 / OVA / OAD / 自定义标记原样展示 */
const kindLabel = computed(() => episodeKindLabel(playerStore.episodeKind));
</script>

<style scoped lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;

.video-title-container {
	width: 100%;
	display: flex;
	flex-direction: column;
	gap: 5px;
	background: linear-gradient(map.get(token.$theme, 'video-controller-dark'), transparent);
	color: #fff;
	padding: 1rem;
	// 全屏下让开顶部刘海，普通浏览器里 env() 取不到值时为 0
	padding-top: calc(1rem + env(safe-area-inset-top, 0px));
	padding-bottom: 2rem;
	padding-right: 4rem;
	&.system {
		// 系统信息模式的紧凑间距同样要叠加安全区，否则全屏时会被刘海压住
		padding-top: calc(5px + env(safe-area-inset-top, 0px));
	}
	.title {
		font-size: 1rem;
	}

	/**
	 * 季 + 集这一行。
	 *
	 * 两个标题都可能很长，允许换行而不是横向溢出；竖线分隔符不参与换行判断，
	 * 由 flex 布局保证它永远夹在两段文字中间。
	 */
	.episode-line {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 8px;
		min-width: 0;
		line-height: 1.5;
	}

	/**
	 * 季标题：描边胶囊 + 偏暗的文字。
	 *
	 * 胶囊形状本身就是「这是分类，不是正文」的信号；底色只加一点点，避免在亮画面上
	 * 变成一块实心白斑。长季名在胶囊内换行，不截断。
	 */
	.season {
		flex: 0 1 auto;
		min-width: 0;
		padding: 1px 8px;
		border: 1px solid rgba(255, 255, 255, 0.28);
		border-radius: 999px;
		background-color: rgba(255, 255, 255, 0.12);
		color: rgba(255, 255, 255, 0.86);
		font-size: 0.75rem;
		line-height: 1.6;
		white-space: normal;
		overflow-wrap: anywhere;
	}

	/** 分隔线：1px 竖线，长度跟当前行高走，明确不是标题里的斜杠 */
	.divider {
		flex: 0 0 auto;
		align-self: stretch;
		width: 1px;
		min-height: 12px;
		margin: 2px 0;
		background-color: rgba(255, 255, 255, 0.42);
	}

	/** 集标题：加粗正文，与季的胶囊拉开层级 */
	.episode {
		flex: 1 1 auto;
		min-width: 0;
		font-size: 0.875rem;
		font-weight: 600;
		color: #fff;
		overflow-wrap: anywhere;
	}

	/**
	 * 集类型标记。
	 *
	 * 遮罩底色是随视频变化的暗渐变，用半透明主题色 + 亮描边保证在任何画面上都能读出来；
	 * 尺寸压到最小，只在集标题末尾补一个词，不抢标题本身。
	 */
	.kind-tag {
		display: inline-block;
		margin-left: 6px;
		padding: 0 5px;
		border: 1px solid color-mix(in srgb, var(--theme) 70%, #fff);
		border-radius: 999px;
		background: color-mix(in srgb, var(--theme) 45%, transparent);
		font-size: 0.6875rem;
		line-height: 1.6;
		vertical-align: middle;
		white-space: nowrap;
	}
	.system-info {
		width: calc(100% + 3rem);
		display: flex;
		flex-direction: row;
		flex-wrap: nowrap;
		align-items: center;
		justify-content: center;
		gap: 1rem;
		font-size: 0.75rem;
		color: map.get(token.$theme, 'l-9');
		opacity: 0.8;
		line-height: 1;
		.info {
			display: flex;
			flex-direction: row;
			flex-wrap: nowrap;
			align-items: center;
			gap: 5px;
		}
		.label {
			line-height: 1;
			gap: 1rem;
		}
	}
}
</style>
