import type { CreateEntryResult } from '@/@types/library-create';
import { WebRoute } from '~shared/web-route-config';
import { openDrawer } from '@/utils/drawer';
import { useVideoStore } from '@/stores/video';
import router from '@/router';
import CreateEntryDrawer from '@/components/library/CreateEntryDrawer.vue';

export interface OpenCreateEntryOptions {
	/** 新建季必须给 */
	seriesId?: string;
	seriesPath?: string;
	seasonCount?: number;
	/** 已有季：标题用于「并入现有季」下拉，目录名用于新建季的判重 */
	seasons?: Array<{ id: string; title: string; directoryName: string }>;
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
