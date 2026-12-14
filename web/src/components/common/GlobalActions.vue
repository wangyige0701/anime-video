<template>
	<!-- 刷新是写操作（服务端要重新扫描目录并落盘）：只读配对设备上不给入口 -->
	<div v-if="canManage" class="global-actions" role="toolbar" aria-label="全局操作">
		<el-tooltip :content="tooltip" placement="bottom">
			<el-button
				class="global-action"
				:class="{ 'is-compact': compact }"
				type="primary"
				plain
				:loading="status.refresh"
				:aria-label="label"
				@click="handleRefresh"
			>
				<template #icon>
					<el-icon><Refresh /></el-icon>
				</template>
				<template v-if="!compact">{{ label }}</template>
			</el-button>
		</el-tooltip>
	</div>
</template>

<script setup lang="ts">
import { Refresh } from '@element-plus/icons-vue';
import { usePlayerStore } from '@/stores/player';
import { useDeviceStore } from '@/stores/device';
import { refreshEmitter } from '@/events/refresh';
import { useVideoStore } from '@/stores/video';
import { useCanManage } from '@/utils/permission';

const playerStore = usePlayerStore();
const videoStore = useVideoStore();
const { isMobile } = storeToRefs(useDeviceStore());
const status = useVueStatusRef('refresh');
const canManage = useCanManage();
const isDetail = computed(() => !!playerStore.seriesId);

/**
 * 窄屏只留图标。
 *
 * 刷新按钮在手机上排在搜索框左边，带文字的版本最少要 120px，
 * 375px 屏里会把搜索框挤成一条缝；图标 + `aria-label` 保留语义。
 */
const compact = computed(() => isMobile.value);
const label = computed(() => {
	if (status.refresh) {
		return '正在同步';
	}
	return isDetail.value ? '刷新当前系列' : '同步视频库';
});
const tooltip = computed(() => (isDetail.value ? '扫描并同步当前系列的视频数据' : '扫描并同步所有系列的视频数据'));

async function handleRefresh() {
	if (status.refresh) {
		return;
	}
	status.onRefresh();
	try {
		if (isDetail.value) {
			// 详情页自己声明刷新目标：季页展示的季可能属于合并进来的成员系列，
			// 播放作用域的 seriesId 是主系列，按它刷新会扫到另一个目录
			const target = videoStore.refreshTargetId || playerStore.seriesId;
			await videoStore.refreshSeries(target);
			// 缓存里的实例已经换新，页面手里的还是旧的：广播出去让它自己重取
			refreshEmitter.emit('refreshed', { seriesId: target });
		} else {
			const series = await videoStore.refresh();
			refreshEmitter.emit('series', series);
		}
		ElMessage.success(isDetail.value ? '当前系列视频数据已刷新' : '视频库已同步');
	} catch (error) {
		const msg = isDetail.value ? '当前系列视频数据刷新失败，请稍后重试' : '视频库同步失败，请稍后重试';
		ElMessage.error(error instanceof Error ? error.message : msg);
	} finally {
		status.offRefresh();
	}
}
</script>

<style scoped lang="scss">
@use '@/scss/mixin/device.scss' as device;
@use '@/scss/token.scss' as token;

.global-actions {
	display: flex;
	align-items: center;
	gap: 8px;
	height: 100%;
	padding-left: 20px;
}

.global-action {
	--el-button-text-color: var(--theme-light-9);
	--el-button-bg-color: var(--theme-dark-3);
	--el-button-border-color: var(--theme-light-5);
	--el-button-hover-text-color: var(--theme-light-9);
	--el-button-hover-bg-color: var(--theme-dark-2);
	--el-button-hover-border-color: var(--theme-light-7);
	--el-button-active-text-color: var(--theme-light-9);
	--el-button-active-bg-color: var(--theme-dark-4);
	--el-button-active-border-color: var(--theme-light-8);
	--el-mask-color-extra-light: rgba(0, 0, 0, 0.18);
	--el-color-primary-light-5: var(--theme-light-7);
	--el-color-primary-light-8: var(--theme-light-5);
	--el-color-primary-light-9: var(--theme-dark-3);
	min-width: 120px;
	border-radius: 10px;
	font-weight: 500;

	// 图标态不参与 120px 的最小宽度竞争，否则窄屏上搜索框没地方站
	&.is-compact {
		flex: none;
		// 做成正方形：宽度靠 padding 撑时按钮不是正方，图标看着会偏左上。
		// 34px 与窄屏顶栏里的搜索框同高（见 Search.vue）
		width: 34px;
		height: 34px;
		min-width: 34px;
		padding: 0;

		// 图标插槽自带 6px 右外边距（给后面的文字留位），没有文字时它会把图标顶偏 3px
		:deep(.el-icon) {
			margin: 0;
			font-size: 16px;
		}

		// 没有文字时 Element Plus 仍会渲染一个空文字容器，它带 6px 左外边距，
		// 把图标整体推左 3px；空容器没有别的用处，直接不占位
		:deep(.el-icon + span) {
			display: none;
		}
	}
}

@include device.mobile {
	// 窄屏顶栏只留「返回」：刷新是管理操作（服务端要重扫目录），手机上把顶栏挤成一排小方块，
	// 而且它与返回按钮挤在一起时会互相压住。真要刷新，手机端在首页下拉/重进即可
	.global-actions {
		display: none;
	}
}
</style>
