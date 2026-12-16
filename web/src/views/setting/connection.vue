<template>
	<ConnectionCard />
</template>

<script setup lang="ts">
import ConnectionCard from '@/components/setting/ConnectionCard.vue';

definePage({
	name: 'SettingConnection',
	meta: {
		title: '设置 · 连接',
	},
});
</script>
