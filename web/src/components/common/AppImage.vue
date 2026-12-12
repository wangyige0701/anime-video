<template>
	<el-image
		ref="imageRef"
		:src="displaySrc"
		:fit="props.fit"
		:preview-src-list="previewList"
		:initial-index="props.initialIndex"
		:preview-teleported="true"
		:hide-on-click-modal="true"
		:class="{ 'is-shimmering': phase === 'loading' }"
		:style="shimmerStyle"
		@load="markLoaded"
		@error="markFailed"
	>
		<template v-if="$slots.error" #error>
			<slot name="error"></slot>
		</template>
		<template v-if="$slots.placeholder" #placeholder>
			<slot name="placeholder"></slot>
		</template>
	</el-image>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useAppImage } from '@/components/common/useAppImage';

/**
 * 统一的图片渲染件（`el-image` 的替代）。
 *
 * 相比直接用 `el-image`，这里多做两件事：
 * 1. 把大图缩到「海报基准宽 220 × 清晰度倍数」再交给浏览器。卡片 183px、详情页海报
 *    220px，而原图常是 1300–4000px；浏览器把原图缩到 1/7 时降采样质量有限，细线和
 *    文字边缘出锯齿，也就是「预览失真」。压缩规则见 `utils/imageCompress.ts`。
 * 2. 加载期显示流光占位（只在进入视口后出现），动画相位与全局时钟对齐。
 *
 * 约定：
 * - `src` 始终是**原图**，压缩图只用于 `<img>` 这一层显示；
 * - `preview` 打开后点击看的是原图（`previewList` 原样交给 el-image）；
 * - 压缩失败（跨域没有 CORS 头、解码失败、格式不支持）自动退回原图，不阻塞、不报错；
 * - `compress` 是「是否允许压缩」的开关：图标、远程图等场景可显式关掉。
 */
const props = withDefaults(
	defineProps<{
		/** 原图地址；空串时 el-image 显示占位底色 */
		src?: string;
		fit?: 'fill' | 'contain' | 'cover' | 'none' | 'scale-down';
		/** 是否允许压缩展示图 */
		compress?: boolean;
		/** 点击是否打开大图预览（预览的是原图） */
		preview?: boolean;
		/** 预览的原图列表：多图轮播传全量，单图可以只给 `src` */
		previewList?: string[];
		/** 预览打开时定位到第几张，对应 `previewList` */
		initialIndex?: number;
		/** 延迟到进入视口再加载与压缩 */
		lazy?: boolean;
	}>(),
	{
		src: '',
		fit: 'cover',
		compress: true,
		preview: false,
		previewList: () => [],
		initialIndex: 0,
		lazy: true,
	},
);

const imageRef = useTemplateRef('imageRef');

const { displaySrc, phase, shimmerStyle, markLoaded, markFailed } = useAppImage({
	// el-image 的 `$el` 就是它渲染的根 div：要拿它量宽度、挂观察器
	element: () => {
		const element = imageRef.value?.$el;
		return element instanceof HTMLElement ? element : null;
	},
	src: () => props.src,
	compress: () => props.compress,
	lazy: () => props.lazy,
});

/** 预览列表永远是原图：压缩图只服务于小尺寸显示 */
const previewList = computed(() => {
	if (!props.preview || !props.src) {
		return [];
	}
	return props.previewList.length ? props.previewList : [props.src];
});
</script>

<style scoped lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;

/**
 * 流光占位。
 *
 * 只在 `loading` 时出现（已进视口、图片还没就位），用伪元素盖在容器上，不额外加 DOM，
 * 也不改变使用方的布局。
 *
 * 走的是成熟骨架屏那套：**半透明玻璃块 + 斜向柔光扫过**。块是页面底色的白色提亮
 * （不掺黑，掺黑在彩色页面上就是一块脏斑）；渐变带 10° 倾角（`100deg`），扫光比容器
 * 宽 2.5 倍，行经时是一整段柔光掠过，而不是一条硬白线。
 *
 * `--shimmer-phase` 由 `utils/shimmer.ts` 按全局时钟算成负延迟，滚动中新出现的占位
 * 与正在跑的那几块同相位，不会各走各的。
 */
.is-shimmering::after {
	content: '';
	position: absolute;
	inset: 0;
	pointer-events: none;
	background-color: map.get(token.$theme, 'shimmer-bg');
	// 细描边勾出图片位的轮廓：白蒙版在亮背景主题上很淡，没有它看不出边界
	box-shadow: inset 0 0 0 1px rgba(#fff, 0.07);
	background-image: linear-gradient(
		100deg,
		transparent 33%,
		map.get(token.$theme, 'shimmer-mid') 43%,
		map.get(token.$theme, 'shimmer-highlight') 50%,
		map.get(token.$theme, 'shimmer-mid') 57%,
		transparent 67%
	);
	background-size: 250% 100%;
	animation: image-shimmer var(--shimmer-duration) linear infinite;
	animation-delay: var(--shimmer-phase, 0ms);
}
</style>
