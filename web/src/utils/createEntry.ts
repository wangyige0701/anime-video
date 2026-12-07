import type { CreateEntryResult } from '@/@types/library-create';
import { computed, onUnmounted, shallowRef, toValue, watchEffect, type MaybeRefOrGetter } from 'vue';
import { WebRoute } from '~shared/web-route-config';
import { openDrawer } from '@/utils/drawer';
import { useVideoStore } from '@/stores/video';
import { useRouter } from 'vue-router';
import CreateEntryDrawer from '@/components/library/CreateEntryDrawer.vue';

/**
 * 「添加」动作的注册表。
 *
 * 悬浮工具在 `App.vue`（滚动状态与回到顶部都在那里），而「添加什么」是页面级的：
 * 首页是给片库添一部动画，详情页是给当前系列添一个季。页面挂载时注册、卸载时注销，
 * 工具组只读 `label` 与 `run`，不关心当前路由是哪个。
 */
export interface CreateEntryAction {
	/** 按钮文案：首页「添加动画」、详情页「添加季」 */
	label: string;
	run: () => unknown | Promise<unknown>;
}

const current = shallowRef<CreateEntryAction | null>(null);

/** 当前页面提供的动作；没有注册时悬浮工具不显示「添加」项（手机与只读设备就是这种情况） */
export const createEntryAction = computed(() => current.value);

/**
 * 在页面里注册「添加」动作。
 *
 * 必须在 `setup` 里调用：注销挂在组件的 `onUnmounted` 上，否则切页后按钮还会指向
 * 已经销毁的页面，点下去打开一个空抽屉。
 */
export function useCreateEntryAction(action: MaybeRefOrGetter<CreateEntryAction | null>) {
	const stop = watchEffect(() => {
		current.value = toValue(action);
	});
	onUnmounted(() => {
		stop();
		current.value = null;
	});
}

/** 由悬浮工具调用；动作自己处理权限与参数 */
export async function runCreateEntry() {
	await current.value?.run();
}

export interface OpenCreateEntryOptions {
	/** 新建季必须给 */
	seriesId?: string;
	seriesPath?: string;
	seasonCount?: number;
	seasons?: Array<{ id: string; title: string }>;
	/** 创建成功后的回调：新建季时由详情页重取系列 */
	onCreated?: (result: CreateEntryResult) => void | Promise<void>;
}

/**
 * 打开新建抽屉并处理结果。
 *
 * 新建系列成功后刷新列表并跳详情页——用户下一步就是往里放视频；
 * 新建季交给调用方（`onCreated`）重取数据，因为只有详情页知道自己的展示状态。
 *
 * 抽屉标题与按钮文案刻意不同：按钮说「添加动画」，标题说「选择动画」——
 * 抽屉里是一排可供选择的作品，不是一张需要先填目录的空表单。
 */
export async function openCreateEntry(
	mode: 'series' | 'season',
	options: OpenCreateEntryOptions = {},
): Promise<CreateEntryResult | null> {
	const router = useRouter();
	const videoStore = useVideoStore();
	const result = await openDrawer<CreateEntryResult>({
		component: CreateEntryDrawer,
		title: mode === 'series' ? '选择动画' : '添加季',
		drawerProps: {
			size: '720px',
			direction: 'rtl',
			closeOnClickModal: false,
		},
		componentProps: {
			mode,
			seriesId: options.seriesId,
			seriesPath: options.seriesPath,
			seasonCount: options.seasonCount,
			seasons: options.seasons,
		},
	}).catch(() => null);

	if (!result) {
		return null;
	}
	if (options.onCreated) {
		await options.onCreated(result);
	}
	if (mode === 'series') {
		await videoStore.refresh().catch(() => null);
		await router.push({
			name: WebRoute.DETAIL,
			params: { seriesId: result.series.id, name: result.series.name },
		});
	}
	return result;
}
