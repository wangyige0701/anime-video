<template>
	<EntryCard
		class="series-card"
		:class="{
			dragging: props.dragging,
			'drop-target': props.dropTarget,
			'is-selecting': props.selectable,
			'is-selected': props.selected,
		}"
		:data-series-id="props.series.id"
		:title="props.series.name"
		:cover="cover"
		:target="{ name: WebRoute.DETAIL, params: { seriesId: props.series.id, name: props.series.name } }"
		:replace="props.replace"
		:last-viewed="props.lastViewed && !props.selectable"
		:last-viewed-label="'最近浏览'"
		:last-viewed-title="LAST_VIEWED_TITLE"
		:collectible="props.collectible"
		:collected="props.collected"
		:removable="props.removable"
		:remove-title="props.removeTitle"
		:selectable="props.selectable"
		@toggle-collect="emit('toggleCollect', props.series.id)"
		@remove="emit('remove', props.series.id)"
		@select="emit('select', props.series.id)"
	>
		<!-- 叠层在卡片背后，只显示被合并系列的首图；指针事件全部穿透，命中检测始终落在卡片上 -->
		<template #overlay>
			<div v-if="stackLayers.length || props.dropTarget" class="stack" aria-hidden="true">
				<div
					v-for="(layer, index) in stackLayers"
					:key="layer.src || index"
					class="stack-layer"
					:class="`is-${layer.state}`"
					:style="layerStyle(index)"
				>
					<!-- 子图加载中不挂图片（只露主题色背卡），失败后移除 img：不把流光/破图搬进这一层 -->
					<img
						v-if="layer.src && layer.state !== 'error'"
						:src="layer.src"
						alt=""
						draggable="false"
						:class="{ 'is-loaded': layer.state === 'ready' }"
						@load="markStackLayer(layer.src, 'ready')"
						@error="markStackLayer(layer.src, 'error')"
					/>
				</div>
				<!-- 拖入反馈：目标卡片上滑出一层，暗示松手后会叠进这里 -->
				<div v-if="props.dropTarget" class="stack-layer incoming"></div>
			</div>
		</template>

		<template #extras>
			<!-- 多选模式：左上角勾选标记，选中后海报再压一层主题色遮罩 -->
			<span v-if="props.selectable" class="select-mark" :class="{ 'is-on': props.selected }" aria-hidden="true">
				<el-icon v-if="props.selected" :size="13"><Check /></el-icon>
			</span>

			<!-- 合并角标与成员面板：脱离入口放在这里，卡片主体仍然只负责跳转 -->
			<el-popover
				v-if="members.length"
				:visible="status.panelVisible"
				@update:visible="setPanelVisible"
				trigger="click"
				placement="bottom-end"
				:width="280"
				popper-class="series-merge-popper"
			>
				<template #reference>
					<!--
						只给数字看不出含义：常态是「叠层图标 + 数字」，悬停时原地展开成「已合并 N 个系列」。
						不用 el-tooltip：套在 popover 的 reference 里会吃掉 click，成员面板打不开（实测）。
						也不用自绘浮层：角标贴着卡片右边缘，浮层向左会溢出卡片、压到相邻项。
						面板打开期间钉住展开态：鼠标移进面板后角标不再收到 hover，否则会中途缩回去。
					-->
					<button
						type="button"
						class="merge-badge"
						:class="{ 'is-pinned': status.panelVisible }"
						data-no-drag
						:aria-label="`已合并 ${members.length} 个系列，点击查看成员`"
						:aria-expanded="status.panelVisible"
					>
						<el-icon class="merge-icon"><Files /></el-icon>
						<span class="merge-count">{{ members.length }}</span>
						<span class="merge-label">已合并 {{ members.length }} 个系列</span>
					</button>
				</template>
				<div class="merge-panel">
					<div class="merge-panel-title">已合并 {{ members.length }} 个系列</div>
					<div v-for="member in members" :key="member.id" class="merge-member">
						<img class="member-cover" :src="coverOf(member)" alt="" />
						<span class="member-title" :title="member.title">{{ member.title }}</span>
						<!-- 脱离合并是写操作：只读设备上成员照旧可见，只是不能改动分组 -->
						<button
							v-if="canManage"
							type="button"
							class="member-detach"
							data-no-drag
							@click.stop="detach(member.id)"
						>
							脱离
						</button>
					</div>
				</div>
			</el-popover>
		</template>
	</EntryCard>
</template>

<script setup lang="ts">
import type { Series } from '@/data/series';
import { Check, Files } from '@element-plus/icons-vue';
import { getMergeCovers, MERGE_STACK_LIMIT } from '@/utils/seriesMerge';
import { getSeriesCoverUrl } from '@/utils/series';
import { WebRoute } from '~shared/web-route-config';
import { useCanManage } from '@/utils/permission';
import EntryCard from './EntryCard.vue';

/** 标注的完整说明；胶囊里放不下这么长，靠 `title` 与无障碍标签补全 */
const LAST_VIEWED_TITLE = '最近浏览的动画';

/**
 * 视频系列卡片。
 *
 * 首页与搜索页展示的是同一种卡片，抽成独立组件后两处复用，
 * 避免为了「跳转时是否替换历史记录」再复制一份模板。
 *
 * 卡片本体（海报、标题、最近浏览标注、右下角操作、悬停反馈）全部由 `EntryCard` 实现，
 * 这里只负责系列独有的部分：合并叠层、合并角标与成员面板、拖拽状态、多选标记。
 *
 * 合并关系建立后，卡片背后按 `members` 顺序叠出最多三层首图；
 * 角标点开是成员面板，脱离操作只改主系列，成员立即恢复为独立卡片。
 */
const props = withDefaults(
	defineProps<{
		/** 要展示的系列 */
		series: Series;
		/**
		 * 是否用 `router.replace` 跳转详情。
		 *
		 * 搜索结果页需要开启：否则从详情返回会回到搜索结果页，
		 * 而用户期望回到进入搜索之前的页面。
		 */
		replace?: boolean;
		/** 已合并进当前系列的成员，顺序与主系列记录的成员顺序一致 */
		members?: Series[];
		/** 当前卡片正在被拖拽 */
		dragging?: boolean;
		/** 当前卡片是拖拽的合法落点 */
		dropTarget?: boolean;
		/** 是否是最近一次浏览的那部作品，首页用来打「最近浏览」标注 */
		lastViewed?: boolean;
		/** 是否显示收藏按钮；首页开启，收藏页与历史页不需要 */
		collectible?: boolean;
		/** 当前是否已收藏，仅控制按钮图标与文案 */
		collected?: boolean;
		/** 是否显示移除按钮；收藏页取消收藏、历史页删除记录都用它 */
		removable?: boolean;
		/** 移除按钮的提示文案，各页面语义不同（取消收藏 / 删除这条记录） */
		removeTitle?: string;
		/** 多选模式：点击卡片改为切换选中，不再跳转详情 */
		selectable?: boolean;
		/** 当前卡片是否已选中 */
		selected?: boolean;
	}>(),
	{
		replace: false,
		members: () => [],
		dragging: false,
		dropTarget: false,
		lastViewed: false,
		collectible: false,
		collected: false,
		removable: false,
		removeTitle: '移除',
		selectable: false,
		selected: false,
	},
);

const emit = defineEmits<{
	(e: 'detach', memberId: string): void;
	(e: 'toggleCollect', seriesId: string): void;
	(e: 'remove', seriesId: string): void;
	(e: 'select', seriesId: string): void;
}>();

/**
 * 卡片封面与叠层首图。
 *
 * 都按合并组的**最终图片顺序**取，而不是各自的 `images[0]`：用户在详情页把成员图片
 * 拖到最前面时，首图可能来自成员系列，卡片必须跟着换。
 */
const mergeCovers = computed(() => getMergeCovers(props.series, props.members));

/** 封面取整组顺序的第一张；没有合并时等价于自己的第一张 */
const cover = computed(() => coverUrl(mergeCovers.value.cover));

/**
 * 成员面板是否打开。
 *
 * 角标的展开态原来只靠 CSS `:hover`。面板是 teleport 到 body 的独立弹层，
 * 鼠标移进面板后角标就失去 hover，文字会缩回数字——用户还在看面板，角标却已经收起。
 * 因此把展开态拆成「悬停」与「面板打开」两个来源，任一成立就展开。
 */
const status = useVueStatusRef('panelVisible');

/** 成员面板只回传布尔值，这里翻译成 on/off */
function setPanelVisible(value: boolean) {
	if (value) {
		status.onPanelVisible();
		return;
	}
	status.offPanelVisible();
}

/**
 * 叠层：除封面来源之外的每个系列各取一张首图，最多三层。
 *
 * 封面已经由卡片本体显示，同一系列再压一层就是重复海报；封面来自成员时，
 * 主系列的首图补到最靠近卡片的一层。无图的系列保留空串占位。
 */
const stackImages = computed(() => mergeCovers.value.stack.slice(0, MERGE_STACK_LIMIT).map((image) => coverUrl(image)));

type StackLayerState = 'loading' | 'ready' | 'error';
/**
 * 叠层子图的加载状态（按图片地址记）。
 *
 * 叠层只在卡片左上露出 8~24px，不适合照搬主图的流光占位与失败占位：
 * - 加载中：不显示图片，只露主题色背卡色块，避免黑色底板与下一层的破图感；
 * - 加载完成：图片淡入；
 * - 加载失败：标记 error 后移除 `<img>`，背卡色块保留，不会出现浏览器破图图标。
 */
const stackStates = reactive<Record<string, StackLayerState>>({});
const stackLayers = computed(() =>
	stackImages.value.map((src) => ({ src, state: src ? (stackStates[src] ?? 'loading') : 'error' })),
);

function markStackLayer(src: string, state: StackLayerState) {
	stackStates[src] = state;
}

// 合并关系或图片顺序变化后清掉旧地址的状态，避免长期缓存页面积累无用的加载结果
watch(stackImages, (next) => {
	const alive = new Set(next.filter(Boolean));
	for (const src of Object.keys(stackStates)) {
		if (!alive.has(src)) {
			delete stackStates[src];
		}
	}
});

function coverUrl(image: string | undefined) {
	return image ? getSeriesCoverUrl({ images: [image] }) : '';
}

function coverOf(member: Series) {
	return coverUrl(mergeCovers.value.covers[member.id]);
}

/**
 * 由近到远逐层偏移，越远越靠上，形成一叠卡片。
 *
 * 横向偏移大于纵向：横向吃掉的是栅格列间距，纵向偏移过大会压到上一行的标题。
 */
const STACK_OFFSETS = [
	{ x: -8, y: -6 },
	{ x: -16, y: -12 },
	{ x: -24, y: -18 },
];

function layerStyle(index: number) {
	const offset = STACK_OFFSETS[Math.min(index, STACK_OFFSETS.length - 1)]!;
	return {
		transform: `translate(${offset.x}px, ${offset.y}px)`,
		zIndex: 20 - index,
	};
}

const canManage = useCanManage();

function detach(memberId: string) {
	emit('detach', memberId);
}
</script>

<style scoped lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;

/**
 * 系列卡自己的状态与装饰。
 *
 * 海报、标题、悬停、最近浏览标注、右下角操作都在 `EntryCard` 里，这里只写
 * 「系列卡独有」的：拖拽/落点状态、叠层、合并角标、多选标记。
 * 需要改到海报内部的地方用 `:deep()`，不要为了几行样式把骨架再抄一遍。
 */
.series-card {
	transition:
		opacity 0.2s ease,
		transform 0.2s ease;

	// 正在被拖拽的卡片留一个淡影，表示它此刻是浮层的来源
	&.dragging {
		opacity: 0.35;
		transform: scale(0.96);
	}

	// 叠层再退开几像素，暗示下面确实还压着卡片
	&:hover .stack {
		transform: translate(-3px, -3px);
	}
}

// 主海报（AppImage）就绪前不露背后叠层：懒加载/加载中时主图区是半透明流光，
// 透出下层子封面与背卡会显得脏。就绪后叠层淡入，子图自己再按加载状态淡入。
.series-card .stack {
	opacity: 0;
}

.series-card:has(.img-wrap .is-ready) .stack {
	opacity: 1;
}

// 拖入反馈必须始终可见：目标主图还没加载好时 stack 仍要以 opacity: 1 露出 incoming 层，
// 不能等 is-ready 才出现合并落点提示
.series-card.drop-target .stack {
	opacity: 1;
}

// 与 .img-wrap 使用同一个宽高比，偏移后的叠层才能和海报严格对齐
.stack {
	position: absolute;
	top: 0;
	left: 0;
	right: 0;
	padding-top: token.$image-radio;
	z-index: 0;
	pointer-events: none;
	transition:
		transform 0.3s ease,
		opacity 0.25s ease;
}

.stack-layer {
	position: absolute;
	inset: 0;
	overflow: hidden;
	border-radius: 10px;
	// 背卡用主题深色渐变而不是近黑的 d-9：子图未加载/失败时只露这一条边，
	// 要和页面底色同一色相，不能像一块突兀的黑板
	background: linear-gradient(155deg, map.get(token.$theme, 'd-6'), map.get(token.$theme, 'd-8'));
	// 亮描边让每一层的边界清晰，否则多张暗色海报叠在一起看不出层数
	box-shadow: 0 0 0 1px map.get(token.$theme, 'l-2');

	img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		// 叠层是背景信息，压暗后才不会和主卡片抢视觉
		filter: brightness(0.7) saturate(0.85);
		// 加载完成前不显示图片：露出的就是上面的主题背卡，失败后组件会把 img 移除
		opacity: 0;
		transition: opacity 0.25s ease;

		&.is-loaded {
			opacity: 1;
		}
	}
}

// 拖入时从远处滑进来的一层，用主题色渐变代表「待合并的卡片」
.incoming {
	background: linear-gradient(135deg, map.get(token.$theme, 'd-7'), map.get(token.$theme, 'primary'));
	opacity: 0;
	animation: stack-suck 0.45s ease-out forwards;
}

@keyframes stack-suck {
	from {
		transform: translate(-36px, -28px) scale(0.9);
		opacity: 0;
	}

	to {
		transform: translate(-24px, -18px) scale(1);
		opacity: 0.85;
	}
}

.drop-target {
	:deep(.img-wrap) {
		animation: target-breathe 0.7s ease-in-out infinite alternate;
		box-shadow:
			0 0 0 2px map.get(token.$theme, 'primary'),
			0 0 24px rgba(0, 0, 0, 0.55);
	}

	// 整个卡片都是落点，用虚线框把可投放区域说清楚
	&::after {
		content: '';
		position: absolute;
		inset: -6px;
		border: 2px dashed map.get(token.$theme, 'primary');
		border-radius: 14px;
		pointer-events: none;
		z-index: 30;
	}
}

@keyframes target-breathe {
	from {
		transform: scale(1);
	}

	to {
		transform: scale(1.04);
	}
}

/**
 * 多选标记。
 *
 * 未选中时是一个半透明空心圆，提示「这里可以点」；选中后换成实心主题色圆点，
 * 同时海报压一层主题色遮罩（见下），远看也能分辨哪几张被勾上了。
 */
.select-mark {
	position: absolute;
	top: 6px;
	left: 6px;
	z-index: 40;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	width: 22px;
	height: 22px;
	border: 1.5px solid rgba(255, 255, 255, 0.85);
	border-radius: 50%;
	background: rgba(0, 0, 0, 0.42);
	color: #fff;
	pointer-events: none;
	transition:
		background-color 0.18s ease,
		border-color 0.18s ease;

	&.is-on {
		border-color: #fff;
		background: var(--theme);
		box-shadow: 0 2px 8px rgba(0, 0, 0, 0.45);
	}
}

// 选中态：主题色薄遮罩 + 内描边，海报内容仍然可辨，但一眼能看出「已选」
.series-card.is-selected :deep(.img-wrap)::before {
	content: '';
	position: absolute;
	inset: 0;
	border-radius: inherit;
	// 主题色与一点纯黑混合：只用主题色时，浅色主题（黄、青）几乎看不出压暗
	background: color-mix(in srgb, var(--theme) 30%, rgba(0, 0, 0, 0.4));
	box-shadow: inset 0 0 0 2px var(--theme);
	pointer-events: none;
}

/**
 * 合并角标。
 *
 * 只有数字时用户看不出这代表什么，补一个「叠层」图标 + 悬浮说明。
 * 海报底色不可控（可能整张偏亮或偏紫），所以用深色描边 + 投影压出边界，
 * 否则角标会「融进」图里；悬停时外扩一圈主题色光环，明确它是可点的控件。
 */
.merge-badge {
	position: absolute;
	top: 6px;
	right: 6px;
	z-index: 40;
	display: inline-flex;
	align-items: center;
	gap: 3px;
	height: 22px;
	padding: 0 7px 0 6px;
	border: 0;
	border-radius: 11px;
	// 窄屏下卡片可能只有一百来像素，展开的文字不能把角标顶出海报
	max-width: calc(100% - 12px);
	// 底色比主题色提亮一档：纯 primary 在深蓝/深绿主题下与海报同族，角标会糊进图里
	background: color-mix(in srgb, var(--theme) 86%, #fff);
	color: map.get(token.$theme, 'l-9');
	font-size: 0.6875rem;
	font-weight: 500;
	line-height: 1;
	cursor: pointer;
	// 三层边界：深色外描边压出轮廓、投影拉开距离、内侧白高光做出凸起感
	box-shadow:
		0 0 0 1.5px rgba(0, 0, 0, 0.5),
		0 2px 10px rgba(0, 0, 0, 0.55),
		inset 0 0 0 1px rgba(255, 255, 255, 0.25);
	transition:
		transform 0.15s ease,
		background-color 0.15s ease,
		box-shadow 0.15s ease;

	// 展开态有两个来源：指针悬停，或成员面板正打开（此时指针已移进弹层）
	&:hover,
	&.is-pinned {
		transform: scale(1.06);
		// 悬停时底色整体提亮一档，比加一圈浅色光环更稳，也不受海报底色影响
		background: color-mix(in srgb, var(--theme) 72%, #fff);
		box-shadow:
			0 0 0 1.5px rgba(0, 0, 0, 0.5),
			0 0 0 4px color-mix(in srgb, var(--theme) 32%, transparent),
			0 4px 12px rgba(0, 0, 0, 0.6),
			inset 0 0 0 1px rgba(255, 255, 255, 0.3);

		.merge-count {
			max-width: 0;
			opacity: 0;
		}

		.merge-label {
			max-width: 120px;
			opacity: 1;
		}
	}
}

.merge-icon {
	font-size: 0.75rem;
}

.merge-count,
.merge-label {
	display: inline-block;
	overflow: hidden;
	white-space: nowrap;
	font-variant-numeric: tabular-nums;
	transition:
		max-width 0.2s ease,
		opacity 0.15s ease;
}

.merge-count {
	max-width: 1.6em;
	opacity: 1;
}

// 悬停展开的说明文字：靠 max-width 过渡，宽度为 0 时不占位
.merge-label {
	max-width: 0;
	opacity: 0;
	text-overflow: ellipsis;
}

// 成员面板的内部结构：内容虽然被 teleport 到 body，但节点仍带本组件的 scope 标记，
// 因此照常写在 scoped 块里（弹层外框的配色见文件末尾的全局块）
.merge-panel-title {
	color: token.$text-color-secondary;
	font-size: 0.75rem;
	padding-bottom: 8px;
	margin-bottom: 8px;
	border-bottom: 1px solid map.get(token.$theme, 'd-7');
}

.merge-member {
	display: flex;
	flex-direction: row;
	align-items: center;
	gap: 8px;
	padding: 4px 0;
}

.member-cover {
	width: 28px;
	height: 38px;
	object-fit: cover;
	border-radius: 4px;
	flex: none;
	background: map.get(token.$theme, 'd-8');
}

.member-title {
	flex: 1;
	min-width: 0;
	overflow: hidden;
	white-space: nowrap;
	text-overflow: ellipsis;
	color: token.$text-color-regular;
	font-size: 0.8125rem;
}

.member-detach {
	flex: none;
	padding: 2px 8px;
	border: 1px solid map.get(token.$theme, 'd-6');
	border-radius: 4px;
	background: transparent;
	color: token.$text-color-secondary;
	font-size: 0.75rem;
	cursor: pointer;
	transition:
		color 0.2s ease,
		border-color 0.2s ease;
	&:hover {
		color: map.get(token.$theme, 'primary');
		border-color: map.get(token.$theme, 'primary');
	}
}
</style>

<style lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;

/**
 * 成员面板是 teleport 到 body 的弹层，不能用 scoped 样式命中，
 * 这里沿用详情页弹层的做法：按 popper-class 覆盖 Element Plus 的默认亮色。
 *
 * 同时设置 CSS 变量而不只是 background，弹层的小箭头才会跟着换色。
 */
body .el-popover.el-popper.series-merge-popper {
	--el-popover-bg-color: #{map.get(token.$theme, 'd-5')};
	--el-popover-border-color: #{map.get(token.$theme, 'l-3')};
	padding: 10px;
	border-color: var(--el-popover-border-color);
	background: var(--el-popover-bg-color);
	box-shadow: 0 0 10px map.get(token.$theme, 'd-4');
	// 小箭头默认取 el-bg-color（亮色），不跟着弹层变量走，必须单独覆盖
	.el-popper__arrow::before {
		background: var(--el-popover-bg-color);
		border-color: var(--el-popover-border-color);
	}
}
</style>
