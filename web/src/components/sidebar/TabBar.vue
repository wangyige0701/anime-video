<template>
	<nav class="tab-bar" aria-label="主导航">
		<router-link v-for="item in NAV_ITEMS" :key="item.name" class="tab-item" :to="{ name: item.name }" replace>
			<span class="icon-wrap">
				<el-icon class="icon" :size="22">
					<component :is="item.icon"></component>
				</el-icon>
			</span>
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
 *
 * 切换标签用 `replace`：标签之间是平级切换，不该在历史里留一串。留着的话
 * 物理返回会先在标签之间来回退，最后才退出应用；现在停在标签页时直接走
 * 「再按一次退出」。
 */
</script>

<style scoped lang="scss">
@use '@/scss/mixin/device.scss' as device;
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
	padding: 0 4px env(safe-area-inset-bottom, 0px);
	// 分界用一道极淡的高光而不是主题色实线：实线会把标签栏切成「贴在页面上的另一块」
	border-top: 1px solid rgba(255, 255, 255, 0.07);
	background-color: color-mix(in srgb, #{map.get(token.$theme, 'sidebar-bg')} 82%, transparent);
	backdrop-filter: blur(20px) saturate(160%);
	box-shadow: 0 -10px 28px rgba(#000, 0.32);
}

.tab-item {
	display: flex;
	flex: 1;
	flex-direction: column;
	gap: 2px;
	align-items: center;
	justify-content: center;
	min-width: 0;
	color: map.get(token.$theme, 'l-6');
	font-size: 0.6875rem;
	line-height: 1;
	text-decoration: none;
	// 触屏不要灰块闪烁，也不要把长按当选字
	-webkit-tap-highlight-color: transparent;
	user-select: none;
	touch-action: manipulation;

	/**
	 * 图标胶囊。
	 *
	 * 选中态用 Material 3 的思路：底色块比只改颜色更容易一眼扫到当前页。
	 * 关键是底色必须和底栏拉开明度差——底栏本身就在主题色系里，早先用
	 * 26%、40% 的主题色叠上去只会微微发暗，小屏上几乎看不出来。
	 */
	.icon-wrap {
		display: grid;
		place-items: center;
		width: 52px;
		height: 28px;
		border-radius: 14px;
		transition:
			background-color 0.22s ease,
			box-shadow 0.22s ease,
			transform 0.16s ease;
	}

	.icon {
		transition: color 0.22s ease;
	}

	.label {
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		transition: color 0.22s ease;
	}

	// 按下反馈：手指落点不确定时，缩放是最直接的「点到了」信号
	&:active .icon-wrap {
		transform: scale(0.9);
	}

	&.router-link-active {
		.icon-wrap {
			// 选中态靠「明度差」而不是色相：底栏本身就是主题色系，用主题色叠主题色
			// 只会微微发暗，扫一眼根本看不出选中（26%、40% 两版都栽在这里）。
			// 反过来做——提亮的实心块 + 品牌色图标，任何主题下都是整屏最亮的一小块；
			// 图标不用近黑，白底上直接显示主题色，比墨色更贴主题也不显脏。
			background-color: color-mix(in srgb, #{map.get(token.$theme, 'l-9')} 92%, transparent);
			box-shadow:
				0 2px 18px color-mix(in srgb, #{map.get(token.$theme, 'primary')} 42%, transparent),
				inset 0 0 0 1px rgba(255, 255, 255, 0.65);
		}

		.icon {
			color: map.get(token.$theme, 'primary');
			animation: tab-icon-pop 0.34s cubic-bezier(0.34, 1.4, 0.64, 1);
		}

		.label {
			color: map.get(token.$theme, 'l-9');
			font-weight: 600;
		}
	}
}

// 切到本页时图标弹一下：只动 transform，不影响胶囊与文字的位置
@keyframes tab-icon-pop {
	0% {
		transform: scale(0.78);
	}
	55% {
		transform: scale(1.12);
	}
	100% {
		transform: scale(1);
	}
}

@media (prefers-reduced-motion: reduce) {
	.tab-item.router-link-active .icon {
		animation: none;
	}
}

// 横屏手机可用高度很小，压掉文字只留图标，尽量把高度还给内容
@include device.short-viewport {
	.tab-bar {
		height: calc(#{token.$tabbar-height} - 8px + env(safe-area-inset-bottom, 0px));
	}
	.tab-item .label {
		display: none;
	}
}
</style>
