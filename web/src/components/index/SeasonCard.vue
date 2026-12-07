<template>
	<div
		class="season-card"
		:class="{ 'is-last-viewed': props.lastViewed }"
		data-no-drag
		:data-entry-id="props.entry.key"
	>
		<!--
			所属系列角标：右上角。合并角标的位置让给它——季卡不参与拖拽合并，
			两张卡同一位置承担「这张卡属于谁」的说明，视觉位置保持统一。
		-->
		<span v-if="hostLabel" class="host-badge" :title="`属于「${hostLabel}」`">
			<el-icon class="host-icon"><Collection /></el-icon>
			<span class="host-text">{{ hostLabel }}</span>
		</span>

		<router-link class="link" :to="props.target" :replace="props.replace">
			<div class="img-wrap">
				<el-image class="img" :src="cover" fit="cover"></el-image>
			</div>
			<div class="name">
				<el-tooltip
					:content="props.entry.title"
					placement="bottom"
					:show-after="300"
					:hide-after="0"
					:enterable="false"
				>
					<span class="name-text">{{ props.entry.title }}</span>
				</el-tooltip>
			</div>
		</router-link>

		<!-- 「上次看到」：历史表是系列维度，季卡只能说明「这个系列最近看过」，不能暗示本季看完 -->
		<span v-if="props.lastViewed" class="last-viewed" :title="LAST_VIEWED_TITLE">
			<span class="last-viewed-dot" aria-hidden="true"></span>
			<span class="last-viewed-label">上次看到</span>
		</span>

		<!-- 收藏仍按系列主节点：写成员系列 id 会让收藏在按系列视图里「消失」 -->
		<div v-if="props.collectible" class="card-actions">
			<button
				type="button"
				class="card-action"
				:class="{ 'is-active': props.collected }"
				data-no-drag
				:title="props.collected ? '取消收藏' : '加入收藏'"
				:aria-label="props.collected ? '取消收藏' : '加入收藏'"
				:aria-pressed="props.collected"
				@click.stop.prevent="emit('toggleCollect', props.entry.mainSeriesId)"
			>
				<el-icon :size="15">
					<StarFilled v-if="props.collected" />
					<Star v-else />
				</el-icon>
			</button>
		</div>
	</div>
</template>

<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router';
import type { IndexEntry } from '@/utils/entries';
import { Collection, Star, StarFilled } from '@element-plus/icons-vue';
import { getSeriesCoverUrl } from '@/utils/series';

/** 标注的完整说明；胶囊里放不下这么长，靠 `title` 与无障碍标签补全 */
const LAST_VIEWED_TITLE = '上次看到的动画';

/**
 * 季卡片（首页「按季」展示时使用）。
 *
 * 与 `SeriesCard` 共用栅格、海报比例与标题排版（都来自 `series-grid` / `image` 混入），
 * 差别只有三处，其余一律保持同一套视觉语言：
 * - 不画合并叠层、不参与拖拽合并（季不是合并单位）；
 * - 右上角显示所属系列标题，代替合并角标；
 * - 「最近浏览」标注改成「上次看到」，避免暗示本季已看完。
 *
 * 卡片字段全部取自 `IndexEntry` 的回落结果（季资料为空时回落到系列），
 * 组件不自己判断「季有没有资料」——那是 `entries.ts` 的唯一职责。
 */
const props = withDefaults(
	defineProps<{
		entry: IndexEntry;
		/** 跳转目标由列表统一决定：季详情页落地前先指向系列详情 */
		target: RouteLocationRaw;
		/** 搜索结果页需要替换历史记录 */
		replace?: boolean;
		/** 是否是最近一次浏览的系列 */
		lastViewed?: boolean;
		/** 是否显示收藏按钮；首页开启 */
		collectible?: boolean;
		/** 当前系列是否已收藏（按主系列） */
		collected?: boolean;
	}>(),
	{
		replace: false,
		lastViewed: false,
		collectible: false,
		collected: false,
	},
);

const emit = defineEmits<{
	(e: 'toggleCollect', seriesId: string): void;
}>();

/**
 * 海报地址。
 *
 * `entry.cover` 已是回落后的绝对路径（季首图 → 系列首图 → 同系列其它季首图），
 * 这里只负责拼成可请求的 URL，不再重新挑图。
 */
const cover = computed(() => (props.entry.cover ? getSeriesCoverUrl({ images: [props.entry.cover] }) : ''));

/** 所属系列标题：与主系列同名时不显示，避免「某动画 / 属于某动画」的废话角标 */
const hostLabel = computed(() => {
	const host = props.entry.hostTitle?.trim() ?? '';
	return host && host !== props.entry.title ? host : '';
});
</script>

<style scoped lang="scss">
@use '@/scss/mixin/device.scss' as device;
@use 'sass:map';
@use '@/scss/token.scss' as token;
@use '@/scss/mixin/image.scss' as image;

.season-card {
	position: relative;
	display: block;
	width: 100%;
	min-width: 0;

	.link {
		position: relative;
		z-index: 10;
		display: block;
		cursor: pointer;
	}

	.img-wrap {
		@include image.image-wrap;
		transition:
			box-shadow 0.3s ease,
			transform 0.3s ease;
		:deep(img) {
			-webkit-user-drag: none;
			user-select: none;
		}
	}

	.img {
		@include image.image;
		transition: transform 0.3s ease;
		user-select: none;
	}

	.name {
		width: 100%;
		color: token.$text-color-regular;
		font-size: 0.875rem;
		line-height: 1;
		padding: 1em 5px;
		text-align: center;
		overflow: hidden;
	}

	.name-text {
		display: inline-block;
		width: 100%;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
		color: map.get(token.$theme, 'l-8');
		transition: color 0.3s ease;
	}

	// 悬停反馈与 `SeriesCard` 完全一致：主题色细描边 + 中性深投影，换主题自动跟随
	&:hover {
		.img-wrap {
			transform: translateY(-2px);
			box-shadow:
				0 0 0 1px map.get(token.$theme, 'l-6'),
				0 16px 32px -12px rgba(0, 0, 0, 0.75);
		}
		.img {
			transform: scale(1.06);
		}
		.name-text {
			color: map.get(token.$theme, 'l-9');
		}
	}
}

/**
 * 所属系列角标。
 *
 * 海报底色不可控，沿用卡片上其它角标的语言：半透明深底 + 内侧亮描边 + 投影；
 * 标题可能很长，窄屏卡片只有一百来像素，所以宽度设上限并省略，完整标题放在 `title` 里。
 */
.host-badge {
	position: absolute;
	top: 6px;
	right: 6px;
	z-index: 40;
	display: inline-flex;
	align-items: center;
	gap: 4px;
	height: 22px;
	padding: 0 8px 0 6px;
	max-width: calc(100% - 12px);
	border-radius: 11px;
	background: rgba(10, 8, 18, 0.72);
	color: rgba(255, 255, 255, 0.92);
	font-size: 0.6875rem;
	line-height: 1;
	// 角标只是说明归属，点它是点卡片（跳转），不要吃掉指针事件
	pointer-events: none;
	backdrop-filter: blur(6px);
	box-shadow:
		inset 0 0 0 1px rgba(255, 255, 255, 0.18),
		0 2px 10px rgba(0, 0, 0, 0.5);
}

.host-icon {
	flex: none;
	font-size: 0.75rem;
	color: map.get(token.$theme, 'l-7');
}

.host-text {
	min-width: 0;
	overflow: hidden;
	white-space: nowrap;
	text-overflow: ellipsis;
}

/**
 * 「上次看到」标注。
 *
 * 与 `SeriesCard` 的「最近浏览」同一形态（深色玻璃胶囊 + 呼吸圆点），
 * 位置也相同（左上角），两种卡片混排时标注的位置一致。
 */
.last-viewed {
	position: absolute;
	top: 6px;
	left: 6px;
	z-index: 40;
	display: inline-flex;
	align-items: center;
	gap: 5px;
	height: 22px;
	padding: 0 9px;
	max-width: calc(100% - 12px);
	border-radius: 11px;
	background: rgba(10, 8, 18, 0.78);
	color: #fff;
	font-size: 0.6875rem;
	font-weight: 600;
	letter-spacing: 0.02em;
	line-height: 1;
	white-space: nowrap;
	pointer-events: none;
	backdrop-filter: blur(6px);
	box-shadow:
		inset 0 0 0 1px rgba(255, 255, 255, 0.22),
		0 2px 10px rgba(0, 0, 0, 0.55),
		0 0 14px color-mix(in srgb, #{map.get(token.$theme, 'primary')} 45%, transparent);
}

.last-viewed-dot {
	width: 6px;
	height: 6px;
	flex: none;
	border-radius: 50%;
	background: map.get(token.$theme, 'l-5');
	box-shadow: 0 0 7px color-mix(in srgb, #{map.get(token.$theme, 'primary')} 85%, transparent);
	animation: season-last-viewed-pulse 1.8s ease-in-out infinite;
}

@keyframes season-last-viewed-pulse {
	0%,
	100% {
		opacity: 1;
	}

	50% {
		opacity: 0.4;
	}
}

@media (prefers-reduced-motion: reduce) {
	.last-viewed-dot {
		animation: none;
	}
}

.last-viewed-label {
	overflow: hidden;
	text-overflow: ellipsis;
}

// 与 `SeriesCard` 的「最近浏览」白圈同义：边界靠纯白外圈，内圈补一层主题色柔光
.season-card.is-last-viewed .img-wrap {
	animation: season-last-viewed-ring 2.6s ease-in-out infinite;
}

@keyframes season-last-viewed-ring {
	0%,
	100% {
		box-shadow:
			0 0 0 3px rgba(255, 255, 255, 0.96),
			0 0 0 6px rgba(8, 6, 16, 0.42),
			0 0 16px rgba(255, 255, 255, 0.18),
			0 10px 24px rgba(0, 0, 0, 0.42);
	}

	50% {
		box-shadow:
			0 0 0 3px rgba(255, 255, 255, 0.96),
			0 0 0 6px rgba(8, 6, 16, 0.42),
			0 0 28px rgba(255, 255, 255, 0.42),
			0 10px 24px rgba(0, 0, 0, 0.42);
	}
}

@media (prefers-reduced-motion: reduce) {
	.season-card.is-last-viewed .img-wrap {
		animation: none;
	}
}

// 卡片操作：容器用 padding-top 撑到海报下沿，按钮落在海报右下角，与系列卡片同一位置
.card-actions {
	position: absolute;
	top: 0;
	left: 0;
	right: 0;
	padding-top: token.$image-radio;
	pointer-events: none;
}

.card-action {
	position: absolute;
	right: 6px;
	bottom: 6px;
	z-index: 40;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	width: 26px;
	height: 26px;
	padding: 0;
	border: 0;
	border-radius: 50%;
	background: rgba(0, 0, 0, 0.55);
	color: rgba(255, 255, 255, 0.88);
	cursor: pointer;
	pointer-events: auto;
	backdrop-filter: blur(6px);
	box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.18);
	opacity: 0;
	transition:
		opacity 0.18s ease,
		background-color 0.18s ease,
		color 0.18s ease;

	.season-card:hover & {
		opacity: 1;
	}

	@include device.coarse-pointer {
		opacity: 1;
	}

	&:hover {
		background: rgba(0, 0, 0, 0.72);
		color: #fff;
	}

	// 已收藏：常显，扫列表时一眼看出哪些作品收藏过
	&.is-active {
		opacity: 1;
		background: color-mix(in srgb, var(--theme) 88%, #000);
		color: map.get(token.$theme, 'l-9');
		box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.3);
	}
}

@include device.mobile {
	.season-card .name {
		padding: 0.5em 2px;
		font-size: 0.8125rem;
	}
}
</style>
