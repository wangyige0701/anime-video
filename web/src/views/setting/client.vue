<template>
	<ClientSettingsCard />
</template>

<script setup lang="ts">
import ClientSettingsCard from '@/components/setting/ClientSettingsCard.vue';

definePage({
	name: 'SettingClient',
	meta: {
		title: '设置 · 客户端',
	},
});
</script>
