<template>
	<el-tooltip content="只同步这一季的资料与集标题" placement="bottom" :show-after="300">
		<el-button class="entry" :disabled="status.opening" @click="open">
			<template #icon>
				<el-icon><Connection /></el-icon>
			</template>
			同步 Bangumi
		</el-button>
	</el-tooltip>
</template>

<script setup lang="ts">
import type { Season } from '@/data/season';
import { Connection } from '@element-plus/icons-vue';
import { buildSeasonSnapshot } from '@/utils/seasonBangumiSync';
import { openDialog } from '@/utils/dialog';
import SyncDialog from './bangumi-sync/SyncDialog.vue';
import { createSeasonScope } from './bangumi-sync/scopes';

/**
 * 季详情页的同步入口。
 *
 * 与系列详情页的入口同构，但范围只有一个季：快照只取这一季，接口走
 * `/data/season/:seasonId/bangumi/*`（`createSeasonScope`）。对话框本身完全复用。
 *
 * `applied` 事件不带数据：季级 `apply` 的返回只有「写了哪些字段」，
 * 页面需要的是完整季 DTO，由页面自己重取一次（那里才知道要不要刷新首页列表）。
 */
const props = defineProps<{
	season: Season;
	/** 这一季所属的系列：封面落在系列目录的 `.img`，接口与展示地址都按它定位 */
	seriesId: string;
	seriesPath: string;
}>();

const emit = defineEmits<{
	(e: 'applied'): void;
}>();

/** 对话框打开期间禁用入口：否则双击会叠出第二个对话框 */
const status = useVueStatusRef('opening');

async function open() {
	if (status.opening) {
		return;
	}
	status.onOpening();
	try {
		const season = props.season;
		const snapshot = buildSeasonSnapshot({
			id: season.id,
			title: season.title,
			description: season.description,
			date: season.date,
			status: season.status,
			types: season.types,
			asEntry: season.asEntry,
			subjectIds: season.subjectIds,
			images: season.images,
			episodes: season.episodes.map((episode) => ({
				id: episode.id,
				title: episode.title,
				kind: episode.kind,
			})),
		});
		const total = await openDialog<number>({
			component: SyncDialog,
			title: '同步 Bangumi',
			dialogProps: { class: 'bangumi-dialog', width: '860px', top: '7vh', closeOnClickModal: false },
			componentProps: {
				scope: createSeasonScope(season.id, props.seriesId, props.seriesPath, snapshot),
				title: season.title,
			},
		});
		ElMessage.success(`已写入 Bangumi 数据 ${total} 项`);
		emit('applied');
	} catch {
		// 取消/关闭是正常路径；写入失败由 API 拦截器统一提示
	} finally {
		status.offOpening();
	}
}
</script>

<style scoped lang="scss">
@use '@/scss/mixin/device.scss' as device;

.entry {
	flex-shrink: 0;
	// 颜色全部来自全局按钮封装，这里只管与标题行的尺寸配合
	height: 32px;
	padding: 0 12px;
	font-size: 0.8125rem;
}

// 窄屏隐藏：季页标题行本来就只剩一百多像素，这个按钮会把标题压成竖排
@include device.mobile {
	.entry {
		display: none;
	}
}
</style>
