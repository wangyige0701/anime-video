<template>
	<div class="entry-card" :class="{ 'is-last-viewed': props.lastViewed }" @click.capture="onCardClickCapture">
		<!-- 叠层等「卡片背后」的内容由使用方决定，必须在链接之前渲染 -->
		<slot name="overlay"></slot>

		<router-link class="link" :to="props.target" :replace="props.replace">
			<!-- `data-drag-visual`：拖拽浮层按海报区域取尺寸与落点，两种卡片都需要这个锚点 -->
			<div class="img-wrap" data-drag-visual>
				<AppImage class="img" :src="props.cover" fit="cover" />
			</div>
			<div class="name">
				<el-tooltip
					:content="props.title"
					placement="bottom"
					:show-after="300"
					:hide-after="0"
					:enterable="false"
				>
					<span class="name-text">{{ props.title }}</span>
				</el-tooltip>
			</div>
		</router-link>

		<!-- 「最近看过」标注：文案由使用方给，历史表是系列维度，季卡只能说「这个系列看过」 -->
		<span v-if="props.lastViewed" class="last-viewed" :title="props.lastViewedTitle">
			<span class="last-viewed-dot" aria-hidden="true"></span>
			<span class="last-viewed-label">{{ props.lastViewedLabel }}</span>
		</span>

		<!-- 角标、多选标记、成员面板等：位置都由各自的 scoped 样式决定 -->
		<slot name="extras"></slot>

		<!--
			卡片操作：收藏或移除。贴在右下角——右上角是角标、左上角是最近浏览标注，
			左下角与右下角冲突最少，而且不压标题。容器用 padding-top 撑到与海报等高，
			这样按钮的 `bottom` 正好落在海报下沿。
		-->
		<div v-if="props.collectible || props.removable" class="card-actions">
			<!--
				提示统一走 `el-tooltip`，与详情页同一套参数：原生 `title` 的延迟与样式
				在深色卡片上不是一个观感。tooltip 的根是 Fragment，只把按钮本身当触发元素，
				不影响 `.card-actions` 的绝对定位与 `.card-action` 的右下角锚点。
			-->
			<el-tooltip
				v-if="props.collectible"
				:content="collectLabel"
				placement="top"
				:show-after="300"
				:hide-after="0"
				:enterable="false"
			>
				<button
					type="button"
					class="card-action"
					:class="{ 'is-active': props.collected }"
					data-no-drag
					:aria-label="collectLabel"
					:aria-pressed="props.collected"
					@click.stop.prevent="emit('toggleCollect')"
				>
					<el-icon :size="15">
						<StarFilled v-if="props.collected" />
						<Star v-else />
					</el-icon>
				</button>
			</el-tooltip>
			<el-tooltip
				v-if="props.removable"
				:content="props.removeTitle"
				placement="top"
				:show-after="300"
				:hide-after="0"
				:enterable="false"
			>
				<button
					type="button"
					class="card-action is-remove"
					data-no-drag
					:aria-label="props.removeTitle"
					@click.stop.prevent="emit('remove')"
				>
					<el-icon :size="15"><Delete /></el-icon>
				</button>
			</el-tooltip>
		</div>
	</div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { RouteLocationRaw } from 'vue-router';
import { Delete, Star, StarFilled } from '@element-plus/icons-vue';
import AppImage from '@/components/common/AppImage.vue';

/**
 * 条目卡片的公共骨架。
 *
 * 首页的系列卡与季卡、收藏页与历史页的系列卡，视觉上是同一张卡：
 * 同一套海报比例、标题排版、悬停反馈、最近浏览标注与右下角操作按钮。
 * 这些**只在这里实现一次**；`SeriesCard` / `SeasonCard` 只负责各自的角标、
 * 合并叠层与拖拽交互，不再各自抄一套样式。
 *
 * 卡片字段全部由使用方算好（季卡片的字段回落是 `entries.ts` 的唯一职责），
 * 这里不判断「有没有季资料」这类业务语义。
 */
const props = withDefaults(
	defineProps<{
		/** 卡片标题，同时作为工具提示与无障碍名称 */
		title: string;
		/** 跳转目标由使用方决定：系列详情或季详情 */
		target: RouteLocationRaw;
		/** 搜索结果页需要替换历史记录 */
		replace?: boolean;
		/** 海报地址；空串时图片组件显示占位底色 */
		cover?: string;
		/** 是否是最近一次浏览的那部作品 */
		lastViewed?: boolean;
		/** 标注文案：系列用「最近浏览」，季用「上次看到」 */
		lastViewedLabel?: string;
		/** 标注的完整说明，胶囊里放不下这么长，靠 `title` 与无障碍标签补全 */
		lastViewedTitle?: string;
		/** 是否显示收藏按钮；首页开启 */
		collectible?: boolean;
		/** 当前是否已收藏，仅控制图标与文案 */
		collected?: boolean;
		/** 是否显示移除按钮；收藏页取消收藏、历史页删除记录都用它 */
		removable?: boolean;
		/** 移除按钮的提示文案，各页面语义不同（取消收藏 / 删除这条记录） */
		removeTitle?: string;
		/** 多选模式：点击海报改为切换选中，不再跳转详情 */
		selectable?: boolean;
	}>(),
	{
		replace: false,
		cover: '',
		lastViewed: false,
		lastViewedLabel: '最近浏览',
		lastViewedTitle: '最近浏览的动画',
		collectible: false,
		collected: false,
		removable: false,
		removeTitle: '移除',
		selectable: false,
	},
);

/**
 * 收藏与移除都不带载荷：卡片不知道收藏主键是「系列 id」还是「合并组主系列 id」，
 * 由使用方按自己的语义补上（季卡必须落到主系列，否则收藏会在按系列视图里消失）。
 */
const emit = defineEmits<{
	(e: 'toggleCollect'): void;
	(e: 'remove'): void;
	(e: 'select'): void;
}>();

/** 收藏按钮的提示兼无障碍名称：随状态在「加入收藏 / 取消收藏」之间切换 */
const collectLabel = computed(() => (props.collected ? '取消收藏' : '加入收藏'));

/**
 * 多选模式下点击海报只切换选中。
 *
 * 必须在**捕获阶段**拦：`router-link` 自己的点击处理挂在 `<a>` 上，冒泡阶段才执行，
 * 那时导航已经发生，`preventDefault()` 来不及。只拦卡片主体（`.link`），
 * 右下角按钮、角标这些控件照旧可用。
 */
function onCardClickCapture(event: MouseEvent) {
	if (!props.selectable) {
		return;
	}
	const target = event.target as HTMLElement | null;
	if (!target?.closest('.link')) {
		return;
	}
	event.preventDefault();
	event.stopPropagation();
	emit('select');
}
</script>

<style scoped lang="scss">
@use '@/scss/mixin/device.scss' as device;
@use 'sass:map';
@use '@/scss/token.scss' as token;
@use '@/scss/mixin/image.scss' as image;

.entry-card {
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
		// 不能给容器铺不透明深色底：主图占位是半透明白玻璃流光，要靠后面的页面主题渐变
		// 透出来才呈主题色；铺 `d-8` 会把流光压成一块近黑块。合并叠层由 SeriesCard 在
		// 主图 is-ready 前整体 opacity: 0，不靠这里的底色遮挡
		transition:
			box-shadow 0.3s ease,
			transform 0.3s ease;
		// 图片组件内部是原生 <img>，不关掉原生拖拽会吞掉拖拽合并后续的 pointermove
		:deep(img) {
			-webkit-user-drag: none;
			user-select: none;
		}
	}

	.img {
		@include image.image;
		transition: transform 0.3s ease;
		// 容器的 user-select 会继承给内部 img；原生拖拽由上面的 :deep(img) 关掉，
		// 在这里写 -webkit-user-drag 对图片组件的根节点无效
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

	/**
	 * 悬停反馈。
	 *
	 * 描边负责勾出边界（任意主题自动跟随），投影只负责让卡片浮起来、不带颜色：
	 * 三层浅色模糊阴影在暗色主题下就是一圈白光晕，海报边界会被糊掉。
	 */
	&:hover {
		.img-wrap {
			transform: translateY(-2px);
			// 取 l-6（主题提亮两档）而不是 primary：深蓝、深绿这类主题的 primary
			// 与页面底色几乎同色，半透明后完全看不出边界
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
 * 「最近看过」标注。
 *
 * 形态是一块深色玻璃胶囊 + 呼吸圆点，和右下角操作按钮同一套语言（半透明黑 + 白字）：
 * 海报底色不可控，浅色胶囊在亮海报上像贴纸、在暗海报上又要额外描边。
 *
 * 卡片本体靠**纯白外圈**提示：页面底色是主题深色，白圈与任何海报都能拉开边界，
 * 主题色描边在同色系页面里几乎看不见。内圈再压一层主题色柔光保留品牌感。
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
	// 窄屏卡片可能只有一百来像素宽，胶囊不能把右上角标挤出去
	max-width: calc(100% - 12px);
	border-radius: 11px;
	background: rgba(10, 8, 18, 0.78);
	color: #fff;
	font-size: 0.6875rem;
	font-weight: 600;
	letter-spacing: 0.02em;
	line-height: 1;
	white-space: nowrap;
	// 标注只是状态提示，不能挡住卡片的点击与拖拽
	pointer-events: none;
	backdrop-filter: blur(6px);
	box-shadow:
		inset 0 0 0 1px rgba(255, 255, 255, 0.22),
		0 2px 10px rgba(0, 0, 0, 0.55),
		0 0 14px color-mix(in srgb, #{map.get(token.$theme, 'primary')} 45%, transparent);
}

// 呼吸圆点：小、亮、只改透明度，比给整块胶囊做动画安静。
// 颜色取 `l-5`（40% 白 + 主题色）：再淡一档就和白色分不出，换主题也看不出变化。
.last-viewed-dot {
	width: 6px;
	height: 6px;
	flex: none;
	border-radius: 50%;
	background: map.get(token.$theme, 'l-5');
	box-shadow: 0 0 7px color-mix(in srgb, #{map.get(token.$theme, 'primary')} 85%, transparent);
	animation: entry-last-viewed-pulse 1.8s ease-in-out infinite;
}

@keyframes entry-last-viewed-pulse {
	0%,
	100% {
		opacity: 1;
	}

	50% {
		opacity: 0.4;
	}
}

.last-viewed-label {
	overflow: hidden;
	text-overflow: ellipsis;
}

// 白圈负责「边界」，呼吸白光负责「被点亮」，外圈再压一条深色分界让白边更利。
// 拖拽落点与多选时都不画：那两种状态下卡片已经有自己的强调，叠在一起会互相抢。
.entry-card.is-last-viewed:not(.drop-target):not(.is-selecting) .img-wrap {
	animation: entry-last-viewed-ring 2.6s ease-in-out infinite;
}

@keyframes entry-last-viewed-ring {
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

// 内圈用主题提亮色柔光：白圈已经勾出边界，这里只补一点「被点亮」的氛围。
// 用 `::after` 而不是 `box-shadow`：`.img-wrap` 的 inset 阴影会被后面的 `<img>` 盖住
.entry-card.is-last-viewed:not(.is-selecting) .img-wrap::after {
	content: '';
	position: absolute;
	inset: 0;
	border-radius: inherit;
	box-shadow:
		inset 0 0 0 1px rgba(255, 255, 255, 0.5),
		inset 0 0 26px color-mix(in srgb, #{map.get(token.$theme, 'primary')} 42%, transparent);
	pointer-events: none;
}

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
	// 必须高于 `.link`（z-index 10），否则按钮会被海报盖住
	z-index: 40;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	width: 26px;
	height: 26px;
	padding: 0;
	border: 0;
	border-radius: 50%;
	// 海报底色不可控：半透明黑底 + 内描边，在亮图与暗图上都能看清图标
	background: rgba(0, 0, 0, 0.55);
	color: rgba(255, 255, 255, 0.88);
	cursor: pointer;
	pointer-events: auto;
	backdrop-filter: blur(6px);
	box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.18);
	// 桌面默认隐形，指针进入卡片才出现；触屏没有悬停，必须常显
	opacity: 0;
	transition:
		opacity 0.18s ease,
		background-color 0.18s ease,
		color 0.18s ease;

	.entry-card:hover & {
		opacity: 1;
	}

	@include device.coarse-pointer {
		opacity: 1;
	}

	&:hover {
		background: rgba(0, 0, 0, 0.72);
		color: #fff;
	}

	// 已收藏：常显。扫列表时要能一眼看出哪些作品收藏过
	&.is-active {
		opacity: 1;
		background: color-mix(in srgb, var(--theme) 88%, #000);
		color: map.get(token.$theme, 'l-9');
		box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.3);
	}

	&.is-remove:hover {
		background: rgba(190, 56, 56, 0.94);
		color: #fff;
	}
}

@media (prefers-reduced-motion: reduce) {
	.last-viewed-dot {
		animation: none;
	}

	.entry-card.is-last-viewed:not(.drop-target):not(.is-selecting) .img-wrap {
		animation: none;
		box-shadow:
			0 0 0 3px rgba(255, 255, 255, 0.96),
			0 0 0 6px rgba(8, 6, 16, 0.42),
			0 0 20px rgba(255, 255, 255, 0.26),
			0 10px 24px rgba(0, 0, 0, 0.42);
	}
}

/**
 * 手机上的卡片文字。
 *
 * 封面在窄屏只有约 150px 宽，标题沿用桌面的 14px 会挤成一列，但 12px 又偏小、
 * 在深色底上不易读，取中间一档并把上下留白收到 0.5em。
 */
@include device.mobile {
	.entry-card .name {
		padding: 0.5em 2px;
		font-size: 0.8125rem;
	}
}
</style>
