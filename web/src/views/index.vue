<template>
	<div class="index">
		<div class="list">
			<IndexList :page-size="40" mark-last-viewed />
		</div>
		<div class="filter">
			<IndexFilterBar />
		</div>
	</div>
</template>

<script setup lang="ts">
import { WebRoute } from '~shared/web-route-config';

/**
 * 组件名必须与 `App.vue` 里 `<keep-alive :include="[WebRoute.INDEX]">` 一致。
 *
 * `<script setup>` 不做声明时用的是文件名推断出的 `index`，与 `Index` 只差大小写，
 * `include` 是严格比较，于是首页根本没被缓存：从详情页后退时列表重建、分页回到第一页，
 * 已加载的页数与滚动位置一起丢掉。
 */
defineOptions({ name: WebRoute.INDEX });

definePage({
	name: 'Index',
	meta: {
		title: '动画管理服务',
	},
});
</script>

<style scoped lang="scss">
@use '@/scss/mixin/device.scss' as device;
@use '@/scss/token.scss' as token;

.index {
	// 过滤栏需要容纳两个分段选择器上方的标签文案，高度比只放控件时更高
	--filter-bar-height: 62px;
	--filter-bar-gap: 5px;
	width: 100%;
	flex: 1;
	display: flex;
	flex-direction: column;
}

// 过滤栏贴在滚动容器底部，列表再长也不需要滚到末尾才能操作过滤
.list {
	flex: 1;
	padding-bottom: 10px;
}

.filter {
	position: sticky;
	bottom: var(--filter-bar-gap);
	width: 100%;
	height: var(--filter-bar-height);
	// 必须高于卡片内部的所有层级（`.link` 10、`.drop-target::after` 30、`.merge-badge` 40）：
	// 这些 z-index 挂在 `.series-card`（未建立层叠上下文）的子元素上，会与外层直接比较，
	// 过滤栏只给 2 时会被滚到底部的卡片整块盖住。低于拖拽浮层（2600）与弹层。
	z-index: 100;
}

@include device.mobile {
	.index {
		--filter-bar-gap: calc(5px + #{token.$tabbar-height} + env(safe-area-inset-bottom, 0px));
		// 列表与它自己内部的列间距共用同一条基线：
		// `--list-gutter` 同时喂给「屏幕边到卡片」与「两列之间」，改一个数就整体收窄或放宽
		--list-gutter: 32px;
		// 过滤栏比列表内容左右各宽 8px：底部这条栏不需要和卡片留白对齐，
		// 贴边一点更稳，也不会在窄屏上显得被两侧挤扁
		--filter-bar-inset: 8px;
		// 留白不再由 `.index` 统一持有：过滤栏与列表的左右基线已经不同了
		padding-inline: 0;
	}

	// 卡片的左右留白仍由 `--list-gutter` 决定，减去页面容器自身的 `$mobile-padding`
	.list {
		padding-inline: calc(var(--list-gutter) - #{token.$mobile-padding});
	}

	// 高度交给内容：栏自己向上撑开（标签多就高），列表让出空间，不是浮在列表上
	.filter {
		height: auto;
		padding-inline: var(--filter-bar-inset);
	}
}
</style>
