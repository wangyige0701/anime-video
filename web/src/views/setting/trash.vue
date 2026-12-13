<template>
	<TrashSettingsCard />
</template>

<script setup lang="ts">
import TrashSettingsCard from '@/components/setting/TrashSettingsCard.vue';

definePage({
	name: 'SettingTrash',
	meta: {
		title: '设置 · 回收站',
	},
});
</script>
