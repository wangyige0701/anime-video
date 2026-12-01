<template>
	<nav class="tab-bar" aria-label="主导航">
		<router-link v-for="item in NAV_ITEMS" :key="item.name" class="tab-item" :to="{ name: item.name }">
			<el-icon class="icon" :size="20">
				<component :is="item.icon"></component>
			</el-icon>
			<span class="label">{{ item.label }}</span>
		</router-link>
	</nav>
</template>

<script setup lang="ts">
import { NAV_ITEMS } from './items';

/**
 * 移动端底部标签栏。
 *
 * 与桌面侧边栏二选一（`Sidebar.vue` 按 `isMobile` 分发）。放底部而不是把侧边栏
 * 缩小：窄屏下左侧浮动条会一直压住内容，底部一条通栏既符合手机习惯，
 * 也不会跟详情页的视频区域抢宽度。
 */
</script>

<style scoped lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;

.tab-bar {
	position: fixed;
	inset: auto 0 0;
	z-index: 800;
	display: flex;
	align-items: stretch;
	height: calc(#{token.$tabbar-height} + env(safe-area-inset-bottom, 0px));
	// 手势条区域不放手势以外的东西，点击目标自动让开
	padding-bottom: env(safe-area-inset-bottom, 0px);
	border-top: 1px solid map.get(token.$theme, 'primary');
	box-shadow: 0 -6px 18px map.get(token.$theme, 'd-3');
	// 背景带一点透明，滚动内容从下方掠过时不至于像贴了块实心板
	background-color: color-mix(in srgb, #{map.get(token.$theme, 'sidebar-bg')} 92%, transparent);
	backdrop-filter: blur(12px);
}

.tab-item {
	flex: 1;
	min-width: 0;
	display: flex;
	flex-direction: column;
	align-items: center;
	justify-content: center;
	gap: 3px;
	color: map.get(token.$theme, 'l-6');
	font-size: 0.75rem;
	line-height: 1;
	text-decoration: none;
	// 触屏不要灰块闪烁，也不要把长按当选字
	-webkit-tap-highlight-color: transparent;
	user-select: none;
	touch-action: manipulation;
	transition: color 0.2s ease;

	.label {
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	&.router-link-active {
		color: map.get(token.$theme, 'l-9');
		font-weight: 500;
		.icon {
			filter: drop-shadow(0 0 4px map.get(token.$theme, 'l-9'));
		}
	}
}

// 横屏手机可用高度很小，压掉文字只留图标，尽量把高度还给内容
@media (max-height: 480px) {
	.tab-bar {
		height: calc(#{token.$tabbar-height} - 8px + env(safe-area-inset-bottom, 0px));
	}
	.tab-item .label {
		display: none;
	}
}
</style>
