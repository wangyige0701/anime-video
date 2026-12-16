<template>
	<div class="image-container">
		<div
			class="image-wrap"
			:class="{ 'more-margin': props.images.length <= 1, 'is-shimmering': showPlaceholder }"
			:style="shimmerStyle"
			@mouseover.stop="onInside"
			@mouseleave.stop="offInside"
		>
			<div
				class="image"
				:class="{ transition: status.transition }"
				:style="{ '--count': props.images.length > 1 ? props.images.length + 1 : 1 }"
			>
				<!--
					详情页不做懒加载：多图轮播会在「图不在视口内」时切过去（横向平移），
					懒加载会让切到的那一张先空着再出现。这里图少、又是首屏内容，全部直出。
				-->
				<template v-for="(image, index) in props.images" :key="image">
					<AppImage
						class="image-view"
						:src="getImageUrl(getSeriesPath(image))"
						fit="cover"
						preview
						:preview-list="previewSrcList"
						:initial-index="index"
						:lazy="false"
					/>
				</template>
				<template v-if="props.images.length > 1">
					<AppImage
						class="image-view"
						:src="getImageUrl(getSeriesPath(props.images[0]!))"
						fit="cover"
						preview
						:preview-list="previewSrcList"
						:initial-index="0"
						:lazy="false"
					/>
				</template>
				<!-- 空图集也要有明确说明：否则这里只是一个看不出是什么的灰块 -->
				<span v-if="!props.images.length && !showPlaceholder" class="empty">暂无图片</span>
			</div>
			<!--
				图片管理入口贴在海报右上角：只要可编辑就出现（不限于多图），
				否则 0 张或 1 张图的系列根本没有地方上传第二张。
				必须 stop 掉 click，否则会同时触发图片组件的大图预览。
			-->
			<el-tooltip
				v-if="editable && !showPlaceholder"
				content="管理图片（上传 / 排序）"
				placement="top"
				:show-after="300"
				:hide-after="0"
				:enterable="false"
			>
				<button type="button" class="manage" aria-label="管理图片" @click.stop="$emit('manage')">
					<el-icon :size="14"><Picture /></el-icon>
				</button>
			</el-tooltip>
		</div>
		<div class="dots" v-if="props.images.length > 1">
			<span
				v-for="(dot, index) in visibleDots"
				:key="index"
				class="dot"
				:class="{ active: activeImage === dot }"
				@click.stop="changeActiveImage(dot)"
				@mouseover.stop="onInside"
				@mouseleave.stop="offInside"
			></span>
			<span v-if="props.images.length > 7" class="dot-count">{{ dotCountLabel }}</span>
		</div>
	</div>
</template>

<script setup lang="ts">
import { Picture } from '@element-plus/icons-vue';
import AppImage from '@/components/common/AppImage.vue';
import { useEditable } from '@/utils/permission';
import { getSeriesPath } from '@/utils/series';
import { getImageUrl } from '~shared/server-route-config';
import { visibleImageDots } from '@/utils/imageDots';
import { shimmerPhase } from '@/utils/shimmer';

const props = withDefaults(
	defineProps<{
		images?: string[];
		/** 详情数据还在加载：用同一套流光占位撑住海报区，别闪「暂无图片」 */
		loading?: boolean;
	}>(),
	{
		images: () => [],
		loading: false,
	},
);
/** 图片排序是写操作：手机与只读设备上不提供 */
const editable = useEditable();

defineEmits<{
	/** 请求打开图片管理面板（上传 + 排序），由详情页负责 */
	(e: 'manage'): void;
}>();

const showPlaceholder = computed(() => props.loading && !props.images.length);
/** 与 `AppImage` 的加载占位共用全局时钟：骨架直接接上图片自己的流光，不各走各的 */
const shimmerStyle = computed(() => (showPlaceholder.value ? { '--shimmer-phase': shimmerPhase() } : {}));

let autoChangeIntervalId: number | null = null;
const status = useVueStatusRef('inside', 'click', 'transition').onTransition();
const autoChangeInterval = ref<number>(5000);
const activeImage = ref('');
const activeIndex = computed(() => Math.max(0, props.images.indexOf(activeImage.value)));
const dotCountLabel = computed(() => `${activeIndex.value + 1}/${props.images.length}`);
const visibleDots = computed(() => visibleImageDots(props.images, activeIndex.value));
const offset = ref(0);
const previewSrcList = computed(() => {
	if (props.images?.length) {
		return props.images.map((image) => getImageUrl(getSeriesPath(image)));
	}
	return [];
});

const watchImages = watch(
	() => props.images,
	(newValue) => {
		if (!activeImage.value) {
			activeImage.value = newValue[0] ?? '';
		}
	},
);
watchEffect(() => {
	const index = props.images.indexOf(activeImage.value);
	if (index !== -1 && index !== offset.value) {
		status.onTransition();
		const oldOffset = offset.value;
		if (!status.click && oldOffset === props.images.length - 1 && index === 0) {
			offset.value = props.images.length;
			setTimeout(() => {
				status.offTransition();
				offset.value = 0;
			}, 300);
		} else {
			offset.value = index;
		}
		status.offClick();
	}
	status.inside;
	autoChangeInterval.value;
	autoChangeImage();
});

function changeActiveImage(image: string) {
	status.onClick();
	watchImages.stop();
	activeImage.value = image;
}

function onInside() {
	status.onInside();
	if (autoChangeIntervalId) {
		clearTimeout(autoChangeIntervalId);
	}
}

function offInside() {
	status.offInside();
}

function autoChangeImage() {
	if (!props.images?.length || props.images.length === 1 || status.inside || !autoChangeInterval.value) {
		return;
	}
	if (autoChangeIntervalId) {
		clearTimeout(autoChangeIntervalId);
	}
	autoChangeIntervalId = setTimeout(() => {
		autoChangeIntervalId = null;
		const nextIndex = (offset.value + 1) % props.images.length;
		activeImage.value = props.images[nextIndex] ?? '';
		autoChangeImage();
	}, autoChangeInterval.value);
}
</script>

<style scoped lang="scss">
@use '@/scss/mixin/device.scss' as device;
@use '@/scss/mixin/text.scss' as text;
@use 'sass:map';
@use '@/scss/token.scss' as token;
@use '@/scss/mixin/image.scss' as image;

.image-container {
	width: 220px;
}
.image-wrap {
	cursor: pointer;
	@include image.image-wrap;
	box-shadow: 0 0 5px map.get(token.$theme, 'l-9');
	background-color: map.get(token.$theme, 'l-3');
	&.more-margin {
		margin-bottom: 30px;
	}
}
.image {
	--count: 1;
	@include image.image;
	width: calc(100% * var(--count));
	display: flex;
	flex-direction: row;
	flex-wrap: nowrap;
	transform: translateX(calc((-100% / var(--count)) * v-bind('offset')));
	&.transition {
		transition: transform 0.3s ease;
	}
}
.image-view {
	width: 100%;
	height: 100%;
	flex: auto;
}

// 空图集的说明：与海报同尺寸居中，界面不至于只剩一块灰色
.empty {
	position: absolute;
	inset: 0;
	display: flex;
	align-items: center;
	justify-content: center;
	@include text.text(0.8125rem, 1.5, map.get(token.$theme, 'l-5'));
}

// 悬停才露出管理入口：常驻会一直压在首图上，改图集也不是高频操作
.manage {
	position: absolute;
	top: 8px;
	right: 8px;
	z-index: 2;
	display: flex;
	align-items: center;
	justify-content: center;
	width: 24px;
	height: 24px;
	padding: 0;
	border: 0;
	border-radius: 6px;
	color: #fff;
	background-color: rgba(#000, 0.55);
	cursor: pointer;
	opacity: 0;
	transition: opacity 0.2s ease;
	&:hover {
		background-color: rgba(#000, 0.78);
	}
	.image-wrap:hover & {
		opacity: 1;
	}
}

/**
 * 没有悬停能力的设备上常显。
 *
 * 手机与只读设备上这个入口根本不渲染（模板由 `editable` 控制），这条规则是给
 * 「触屏电脑」用的：Windows 平板模式下 `(hover: none)` 成立，
 * 只靠 hover 显示的话整个按钮永远是空的。
 */
@include device.coarse-pointer {
	.manage {
		opacity: 1;
		width: 28px;
		height: 28px;
	}
}

.dots {
	height: 30px;
	display: flex;
	flex-direction: row;
	flex-wrap: nowrap;
	justify-content: center;
	align-items: center;
	gap: 8px;
	max-width: 100%;
}
.dot-count {
	white-space: nowrap;
	font-size: 0.625rem;
	color: map.get(token.$theme, 'l-8');
}
.dot {
	--size: 8px;
	cursor: pointer;
	width: var(--size);
	height: var(--size);
	border-radius: 50%;
	background-color: map.get(token.$theme, 'l-9');
	transition: all 0.3s ease;
	&.active {
		background-color: #fff;
		transform: scale(1.2);
	}
}

// 窄屏与标题并排，220px 会把信息区挤到无路可走。
// 116px 是「看得出封面细节」与「信息区还剩 223px」之间的平衡点
@include device.mobile {
	.image-container {
		width: 116px;
	}

	/**
	 * 单张图片没有分页器，不预留它的高度。
	 *
	 * `.more-margin` 的 30px 是为了让「只有一张图」的图文块与「多图 + 圆点」时一样高，
	 * 桌面两栏并排时对齐用得上。手机上它是海报下方凭空多出来的一条空白，会把
	 * 「剧情简介」整段往下推，所以只在窄屏收回；多图时圆点压在封面上（见下）。
	 */
	.image-wrap.more-margin {
		margin-bottom: 0;
	}

	/**
	 * 分页器压在封面底部。
	 *
	 * 手机上封面只有 116px 宽、174px 高，分页器却要占 30px 行高：图文块被顶得比
	 * 右边的信息列还高，看着像封面被挤小了一圈，底下还多出一条空白。
	 * 改成绝对定位叠在封面上——不占行高，封面能占满整列；圆点同时收到 6px。
	 */
	.image-container {
		position: relative;
		// 不拉伸到信息列的高度，否则圆点会跑到信息列底部去
		align-self: flex-start;
	}

	.dots {
		position: absolute;
		left: 50%;
		bottom: 6px;
		transform: translateX(-50%);
		height: auto;
		gap: 5px;
		padding: 3px 6px;
		border-radius: 999px;
		// 封面上半部分常常是浅色，白点直接压上去会看不见
		background-color: rgba(#000, 0.35);
	}

	.dot {
		--size: 6px;
		position: relative;
		// 视觉只有 6px，手指按不准：把热区扩到 18px
		&::after {
			content: '';
			position: absolute;
			inset: -6px;
		}
	}
}
</style>
