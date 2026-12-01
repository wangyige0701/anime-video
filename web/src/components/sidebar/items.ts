import type { SidebarItem } from '@/@types/sidebar';
import { Clock, HomeFilled, Setting, Star } from '@element-plus/icons-vue';

/**
 * 主导航入口。
 *
 * 桌面侧边栏（`Struct.vue`）与移动端底部标签栏（`TabBar.vue`）共用同一份，
 * 加一个入口只改这里，两种形态不会走散。
 */
export const NAV_ITEMS: Array<SidebarItem> = [
	{
		label: '首页',
		name: 'Index',
		icon: HomeFilled,
	},
	{
		label: '收藏',
		name: 'Collect',
		icon: Star,
	},
	{
		label: '历史',
		name: 'History',
		icon: Clock,
	},
	{
		label: '设置',
		name: 'Setting',
		icon: Setting,
	},
];
