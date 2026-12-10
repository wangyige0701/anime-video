<template>
	<!-- 两张卡片是同一页的两个面板：必须有间隙，否则两条边框贴在一起像一张被切成两半的卡片 -->
	<div class="download-settings">
		<DownloadSettingsCard :view="view" :loading="status.loading" />
		<DownloadEngineCard :view="view" :loading="status.loading" />
	</div>
</template>

<script setup lang="ts">
import DownloadSettingsCard from '@/components/setting/DownloadSettingsCard.vue';
import DownloadEngineCard from '@/components/setting/DownloadEngineCard.vue';
import { useSettingsStore } from '@/stores/settings';

definePage({
	name: 'SettingDownload',
	meta: {
		title: '设置 · 下载源',
	},
});

const settingsStore = useSettingsStore();
const view = computed(() => settingsStore.view);
const status = useVueStatusRef('loading').onLoading();

onMounted(async () => {
	try {
		await settingsStore.ensure();
	} finally {
		status.offLoading();
	}
});
</script>

<style scoped lang="scss">
/**
 * 面板间距。
 *
 * `SettingSection` 的 `.panel` 自己没有外边距（其它分组只有一张卡片），所以两张卡片
 * 直接相邻时边框会贴死。这里由页面统一给纵向间距，与面板内部的 `panel-body` 间距同一量级。
 */
.download-settings {
	display: flex;
	flex-direction: column;
	gap: 16px;
}
</style>
