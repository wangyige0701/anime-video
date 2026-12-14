<template>
	<EntryCard
		class="season-card"
		:title="props.entry.title"
		:cover="cover"
		:target="props.target"
		:replace="props.replace"
		:last-viewed="props.lastViewed"
		last-viewed-label="上次看到"
		:last-viewed-title="LAST_VIEWED_TITLE"
		:collectible="props.collectible"
		:collected="props.collected"
		data-no-drag
		@mouseenter="startBadgeScroll"
		@mouseleave="stopBadgeScroll"
		@toggle-collect="emit('toggleCollect', props.entry.mainSeriesId)"
	>
		<!--
			所属系列角标在海报左下角，避免与左上角的“上次看到”重叠。
		-->
		<template #extras>
			<span v-if="hostLabel" class="host-badge" :title="`属于「${hostLabel}」`">
				<el-icon class="host-icon"><Collection /></el-icon>
				<span ref="hostText" class="host-text">
					<span ref="hostTextInner">{{ hostLabel }}</span>
				</span>
			</span>
		</template>
	</EntryCard>
</template>

<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router';
import type { IndexEntry } from '@/utils/entries';
import { Collection } from '@element-plus/icons-vue';
import { onBeforeUnmount } from 'vue';
import { getSeriesCoverUrl } from '@/utils/series';
import EntryCard from './EntryCard.vue';

/** 标注的完整说明；胶囊里放不下这么长，靠 `title` 与无障碍标签补全 */
const LAST_VIEWED_TITLE = '上次看到的动画';

/**
 * 季卡片（首页「按季」展示时使用）。
 *
 * 卡片本体（海报、标题、操作按钮、悬停反馈）与系列卡完全一致，全部由 `EntryCard` 实现；
 * 这里只加季独有的两处差异：
 * - 不画合并叠层、不参与拖拽合并（季不是合并单位，卡片根节点带 `data-no-drag`）；
 * - 海报左下角显示所属系列标题，避开最近观看标记；标注文案是「上次看到」而不是「最近浏览」，
 *   因为历史表是系列维度，不能暗示本季已看完。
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

const hostText = ref<HTMLElement | null>(null);
const hostTextInner = ref<HTMLElement | null>(null);
let badgeAnimation: Animation | null = null;

/** 标记不接管卡片点击，所以从卡片悬停启动；只在文字溢出时横向滚动。 */
function startBadgeScroll() {
	if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
		return;
	}
	const viewport = hostText.value;
	const inner = hostTextInner.value;
	if (!viewport || !inner) {
		return;
	}
	const distance = inner.scrollWidth - viewport.clientWidth;
	if (distance <= 0) {
		return;
	}
	badgeAnimation = inner.animate([{ transform: 'translateX(0)' }, { transform: `translateX(-${distance}px)` }], {
		duration: Math.max(1800, distance * 45),
		delay: 500,
		direction: 'alternate',
		iterations: Infinity,
		easing: 'ease-in-out',
	});
}

function stopBadgeScroll() {
	badgeAnimation?.cancel();
	badgeAnimation = null;
}

// 列表分页或模式切换会销毁卡片，不能让 Web Animations 留在已移除的节点上。
onBeforeUnmount(stopBadgeScroll);
</script>

<style scoped lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;
@use '@/scss/mixin/device.scss' as device;

/**
 * 所属系列角标（季卡唯一的独有样式）。
 *
 * 海报底色不可控，沿用卡片上其它角标的语言：半透明深底 + 内侧亮描边 + 投影；
 * 标题可能很长，窄屏卡片只有一百来像素，所以宽度设上限并省略，完整标题放在 `title` 里。
 */
.host-badge {
	position: absolute;
	bottom: 52px;
	left: 6px;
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
	@include device.mobile {
		bottom: 34px;
	}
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
	span {
		display: inline-block;
	}
}
</style>
