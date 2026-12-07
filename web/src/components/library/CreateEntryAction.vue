<template>
	<el-tooltip v-if="editable" :content="tooltip" placement="bottom" :show-after="300">
		<el-button
			class="create-entry-action"
			:class="{ header: isHeader }"
			:type="isHeader ? 'primary' : 'default'"
			:plain="isHeader"
			:disabled="status.opening"
			@click="open"
		>
			<template #icon>
				<el-icon><Plus /></el-icon>
			</template>
			{{ label }}
		</el-button>
	</el-tooltip>
</template>

<script setup lang="ts">
import type { CreateEntryResult } from '@/@types/library-create';
import { Plus } from '@element-plus/icons-vue';
import { WebRoute } from '~shared/web-route-config';
import { openDrawer } from '@/utils/drawer';
import { useEditable } from '@/utils/permission';
import { useVideoStore } from '@/stores/video';
import CreateEntryDrawer from './CreateEntryDrawer.vue';

/**
 * 「新建系列 / 新建季」的入口按钮。
 *
 * 只做三件事：判定能不能点、打开抽屉、把结果转成「刷新 + 跳转 / 通知详情页」。
 * 抽屉内容在 `CreateEntryDrawer.vue`，这里不掺业务步骤。
 *
 * 可见性用 `useEditable()`（电脑形态且管理权限）：建目录是不可逆的写操作，
 * 手机与只读设备连入口都不该看见；服务端 `/data` 的 `localOnly` 是最终裁判。
 */
const props = defineProps<{
	mode: 'series' | 'season';
	/** 新建季必须给 */
	seriesId?: string;
	seriesPath?: string;
	seasonCount?: number;
	/** 顶栏按钮要跟「同步视频库」同一套深色样式；详情页标题行用默认按钮 */
	variant?: 'header' | 'inline';
}>();

const emit = defineEmits<{
	(e: 'created', result: CreateEntryResult): void;
}>();

const router = useRouter();
const videoStore = useVideoStore();
const editable = useEditable();
const status = useVueStatusRef('opening');

const isSeries = computed(() => props.mode === 'series');
const isHeader = computed(() => props.variant === 'header');
const label = computed(() => (isSeries.value ? '新建系列' : '新建季'));
const tooltip = computed(() => (isSeries.value ? '在允许的根目录下新建系列与首季' : '在当前系列下新建一个季'));

async function open() {
	status.onOpening();
	try {
		const result = await openDrawer<CreateEntryResult>({
			component: CreateEntryDrawer,
			title: label.value,
			drawerProps: {
				// 设计 03 的 4.1：宽抽屉 720px，上限与窄屏由 elements/drawer.scss 收口
				size: '720px',
				direction: 'rtl',
				// 三步里都是用户输入，误点遮罩就全丢了；关闭走取消按钮或右上角
				closeOnClickModal: false,
			},
			componentProps: {
				mode: props.mode,
				seriesId: props.seriesId,
				seriesPath: props.seriesPath,
				seasonCount: props.seasonCount,
			},
		});
		emit('created', result);
		if (isSeries.value) {
			await runSeriesCreated(result);
		}
	} catch {
		// 用户取消：什么都不做
	} finally {
		status.offOpening();
	}
}

/** 新建系列：刷新列表并直接进详情页，用户下一步就是往里放视频 */
async function runSeriesCreated(result: CreateEntryResult) {
	await videoStore.refresh().catch(() => null);
	await router.push({
		name: WebRoute.DETAIL,
		params: { seriesId: result.series.id, name: result.series.name },
	});
}
</script>

<style scoped lang="scss">
.create-entry-action {
	flex-shrink: 0;
}

/* 顶栏与「同步视频库」并排：同一套深色变量，否则白底按钮在深色顶栏上跳出来 */
.create-entry-action.header {
	--el-button-text-color: var(--theme-light-9);
	--el-button-bg-color: var(--theme-dark-3);
	--el-button-border-color: var(--theme-light-5);
	--el-button-hover-text-color: var(--theme-light-9);
	--el-button-hover-bg-color: var(--theme-dark-2);
	--el-button-hover-border-color: var(--theme-light-7);
	--el-button-active-text-color: var(--theme-light-9);
	--el-button-active-bg-color: var(--theme-dark-4);
	--el-button-active-border-color: var(--theme-light-8);
	--el-color-primary-light-5: var(--theme-light-7);
	--el-color-primary-light-8: var(--theme-light-5);
	--el-color-primary-light-9: var(--theme-dark-3);
	min-width: 110px;
	border-radius: 10px;
	font-weight: 500;
}
</style>
