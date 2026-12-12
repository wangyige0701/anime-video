<template>
	<ImageSettingsCard />
</template>

<script setup lang="ts">
import ImageSettingsCard from '@/components/setting/ImageSettingsCard.vue';

definePage({
	name: 'SettingImage',
	meta: {
		title: '设置 · 图片',
	},
});
</script>
