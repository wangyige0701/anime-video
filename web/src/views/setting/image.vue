<template>
	<ImageSettingsCard />
	<!-- 清理会删磁盘文件：只给有编辑权限的用户（电脑形态 + 管理权限）看这个入口 -->
	<ImageCleanupCard v-if="editable" />
</template>

<script setup lang="ts">
import ImageCleanupCard from '@/components/setting/ImageCleanupCard.vue';
import ImageSettingsCard from '@/components/setting/ImageSettingsCard.vue';
import { useEditable } from '@/utils/permission';

/**
 * 「图片」分组：上面是这台设备的显示偏好（压缩阈值 / 清晰度），
 * 下面是片库的零引用图片清理。
 *
 * 清理入口按 `useEditable()`（电脑形态 且 管理权限）显隐：它会删磁盘文件，
 * 只读设备与手机不该看到；服务端每个接口另有 `@AdminOnly()`，界面只是第一层。
 */
const editable = useEditable();

definePage({
	name: 'SettingImage',
	meta: {
		title: '设置 · 图片',
	},
});
</script>
