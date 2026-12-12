<template>
	<!-- 两张卡片是同一页的两个面板：间距由 `.setting-content` 统一给（见 setting.vue） -->
	<DownloadSettingsCard :view="view" :loading="status.loading" />
	<DownloadEngineCard :view="view" :loading="status.loading" />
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
