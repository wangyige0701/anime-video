<template>
	<div class="setting">
		<h1>设置</h1>

		<div class="setting-body">
			<!-- 每个分组是独立子路由，刷新后仍停留在当前分组 -->
			<nav ref="menuRef" class="setting-menu">
				<div v-for="group in visibleGroups" :key="group.label" class="menu-group">
					<span class="group-label">{{ group.label }}</span>
					<router-link
						v-for="item in group.items"
						:key="item.name"
						class="menu-item"
						:to="{ name: item.name }"
					>
						<el-icon class="icon"><component :is="item.icon" /></el-icon>
						<span class="label">{{ item.label }}</span>
					</router-link>
				</div>
			</nav>

			<div class="setting-content">
				<router-view />
			</div>
		</div>
	</div>
</template>

<script setup lang="ts">
import type { Component } from 'vue';
import { useResizeObserver } from '@vueuse/core';
import {
	Brush,
	Cellphone,
	Connection,
	Delete,
	Download,
	Link,
	MagicStick,
	Picture,
	VideoPlay,
} from '@element-plus/icons-vue';
import { getNativeBridge } from '@/native/bridge';
import { useEditable } from '@/utils/permission';

definePage({
	name: 'Setting',
	meta: {
		title: '设置',
	},
	// 侧边栏「设置」指向父级，进入时先落在外观分组
	redirect: {
		name: 'SettingAppearance',
	},
});

/**
 * 设置分组。
 *
 * 「通用」放本机偏好（外观、播放器），「外部服务」放需要凭据的第三方接口；
 * 新增分组时往这里加一项即可，菜单按组渲染，不需要改模板。
 */
type SettingRouteName =
	| 'SettingAppearance'
	| 'SettingPlayer'
	| 'SettingImage'
	| 'SettingClient'
	| 'SettingConnection'
	| 'SettingTrash'
	| 'SettingAi'
	| 'SettingBangumi'
	| 'SettingDownload';

interface SettingGroup {
	label: string;
	items: Array<{ label: string; name: SettingRouteName; icon: Component; nativeOnly?: boolean }>;
}

const groups: SettingGroup[] = [
	{
		label: '通用',
		items: [
			{ label: '外观', name: 'SettingAppearance', icon: Brush },
			{ label: '播放器', name: 'SettingPlayer', icon: VideoPlay },
			{ label: '图片', name: 'SettingImage', icon: Picture },
			{ label: '客户端', name: 'SettingClient', icon: Cellphone },
			{ label: '连接', name: 'SettingConnection', icon: Link, nativeOnly: true },
			{ label: '回收站', name: 'SettingTrash', icon: Delete },
		],
	},
	{
		label: '外部服务',
		items: [
			{ label: 'AI 接口', name: 'SettingAi', icon: MagicStick },
			{ label: 'Bangumi', name: 'SettingBangumi', icon: Connection },
			{ label: '下载源', name: 'SettingDownload', icon: Download },
		],
	},
];

/**
 * 只在可编辑的电脑上开放的分组。
 *
 * 「客户端」显示一次性配对码，「外部服务」要填服务端凭据、还要读写片库的季集标题，
 * 都属于服务端管理员的操作。手机与「只读配对」的设备连入口一起收掉：能点开却只能
 * 看到「不可用」或一步一个 403，比看不到更让人困惑；服务端另有本机校验兜底
 * （`server/middlewares/local-only.ts`）。
 */
const PC_ONLY_ROUTES: SettingRouteName[] = [
	'SettingClient',
	'SettingTrash',
	'SettingAi',
	'SettingBangumi',
	'SettingDownload',
];

const editable = useEditable();
const router = useRouter();
const route = useRoute();
/** 「连接」分组只对安卓壳有意义：浏览器里没有原生连接页可切换 */
const inNativeShell = !!getNativeBridge();

const visibleGroups = computed(() =>
	groups
		.map((group) => ({
			...group,
			items: group.items.filter(
				(item) =>
					(!PC_ONLY_ROUTES.includes(item.name) || editable.value) && (!item.nativeOnly || inNativeShell),
			),
		}))
		.filter((group) => group.items.length > 0),
);

const menuRef = useTemplateRef('menuRef');
const visibleMenuKey = computed(() =>
	visibleGroups.value.map((group) => group.items.map((item) => item.name).join(',')).join('|'),
);

/** 窄屏顶部标签横向滚动：把当前激活项滚到可达范围的中间，两侧顶到头时自然贴边 */
function scrollActiveIntoCenter(behavior: ScrollBehavior = 'auto') {
	const menu = menuRef.value;
	if (!menu) {
		return;
	}
	const active = menu.querySelector<HTMLElement>('.menu-item.router-link-active');
	if (!active) {
		return;
	}
	const max = menu.scrollWidth - menu.clientWidth;
	// 桌面是竖排菜单，没有横向溢出；不在这里动它的滚动位置
	if (max <= 0) {
		return;
	}
	const menuRect = menu.getBoundingClientRect();
	const activeRect = active.getBoundingClientRect();
	const activeCenter = activeRect.left - menuRect.left + menu.scrollLeft + activeRect.width / 2;
	const target = Math.min(max, Math.max(0, activeCenter - menu.clientWidth / 2));
	if (Math.abs(target - menu.scrollLeft) < 1) {
		return;
	}
	const reduceMotion =
		typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
	menu.scrollTo({ left: target, behavior: behavior === 'smooth' && !reduceMotion ? 'smooth' : 'auto' });
}

onMounted(async () => {
	await nextTick();
	scrollActiveIntoCenter('auto');
});

// 切换分组后选中项变化，重新居中；权限/壳环境让分组项显隐变化时也重新对齐
watch(
	[() => route.name, visibleMenuKey],
	() => {
		void nextTick(() => scrollActiveIntoCenter('smooth'));
	},
	{ flush: 'post' },
);

// 旋转屏幕/拖动窗口跨过断点时菜单宽度改变，按新的可达范围重新定位
useResizeObserver(menuRef, () => scrollActiveIntoCenter('auto'));

// 直接输入地址进到被收掉的分组时退回外观，否则会停在空白页
watchEffect(() => {
	const current = String(route.name ?? '') as SettingRouteName;
	const hiddenByPermission = PC_ONLY_ROUTES.includes(current) && !editable.value;
	const hiddenInBrowser = current === 'SettingConnection' && !inNativeShell;
	if (hiddenByPermission || hiddenInBrowser) {
		void router.replace({ name: 'SettingAppearance' });
	}
});
</script>

<style scoped lang="scss">
@use '@/scss/mixin/device.scss' as device;
@use '@/scss/token.scss' as token;
@use '@/scss/mixin/text.scss' as text;
@use 'sass:map';

.setting {
	display: flex;
	flex-direction: column;
	gap: 18px;
	width: 100%;
	max-width: 980px;
	padding-bottom: 20px;

	h1 {
		margin: 0;

		@include text.text(1.5rem, 1.3, token.$text-color-primary);

		font-weight: 600;
	}
}

.setting-body {
	display: flex;
	align-items: flex-start;
	gap: 20px;
}

.setting-menu {
	position: sticky;
	top: 0;
	display: flex;
	flex: 0 0 164px;
	flex-direction: column;
	gap: 14px;
	padding: 10px;
	border: 1px solid rgba(255, 255, 255, 0.08);
	border-radius: token.$radius-ex-lg;
	background-color: rgba(0, 0, 0, 0.22);
}

.menu-group {
	display: flex;
	flex-direction: column;
	gap: 2px;
}

.group-label {
	padding: 4px 10px 6px;

	@include text.text(0.6875rem, 1.4, map.get(token.$theme, 'l-6'));

	letter-spacing: 0.06em;
}

.menu-item {
	position: relative;
	display: flex;
	align-items: center;
	gap: 9px;
	padding: 9px 10px;
	border-radius: token.$radius-sm;

	@include text.text(0.875rem, 1.3, map.get(token.$theme, 'l-8'));

	text-decoration: none;
	transition:
		background-color 0.18s ease,
		color 0.18s ease;

	.icon {
		@include text.text(15px, 1, map.get(token.$theme, 'l-7'));

		transition: color 0.18s ease;
	}

	&:hover {
		color: #fff;
		background-color: rgba(255, 255, 255, 0.06);

		.icon {
			color: #fff;
		}
	}

	// 子路由激活时同时带 router-link-active，不需要额外维护选中态
	&.router-link-active {
		color: #fff;
		background-color: rgba(255, 255, 255, 0.1);

		.icon {
			color: #fff;
		}

		&::before {
			content: '';
			position: absolute;
			top: 50%;
			left: 0;
			width: 2px;
			height: 16px;
			border-radius: 0 2px 2px 0;
			background-color: map.get(token.$theme, 'l-9');
			transform: translateY(-50%);
		}
	}
}

/**
 * 内容区。
 *
 * 一个分组里可能有两张面板（图片：压缩设置 + 清理；下载源：搜源 + 下载器）。页面组件的
 * 根是「片段」时，两块面板**直接就是这里的子节点**，间距必须由容器给——`SettingSection`
 * 的 `.panel` 自己没有外边距（大多数分组只有一张卡），相邻时两条边框会贴成一张卡。
 */
.setting-content {
	display: flex;
	flex: 1;
	flex-direction: column;
	min-width: 0;
	gap: 16px;
}

// 窄屏下侧边菜单横占一列会把面板挤到 400px 以内，改成一行标签
@include device.mobile {
	.setting-body {
		flex-direction: column;
		// 纵向排列后交叉轴变成横向：`flex-start` 会让面板按内容宽度收缩，右侧留出一条空白。
		// 改成 stretch 后 `.setting-content` 自然撑满整行，不需要再给它补 `width: 100%`
		align-items: stretch;
	}

	.setting-menu {
		position: static;
		flex: none;
		flex-flow: row nowrap;
		align-items: center;
		gap: 4px;
		width: 100%;
		// 单行横向滚动，不再换行；滚动条隐藏，触屏直接滑动
		overflow-x: auto;
		overflow-y: hidden;
		overscroll-behavior-x: contain;
		-webkit-overflow-scrolling: touch;
		scrollbar-width: none;

		&::-webkit-scrollbar {
			display: none;
		}
	}

	.menu-group {
		flex: 0 0 auto;
		flex-flow: row nowrap;
		align-items: center;
		gap: 4px;
	}

	.menu-item {
		flex: 0 0 auto;
		white-space: nowrap;
	}

	.group-label {
		display: none;
	}
}
</style>
