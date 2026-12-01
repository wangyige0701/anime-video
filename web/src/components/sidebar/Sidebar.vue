<template>
	<TabBar v-if="isMobile" />
	<Struct v-else />
</template>

<script setup lang="ts">
import { useDeviceStore } from '@/stores/device';
import Struct from './Struct.vue';
import TabBar from './TabBar.vue';

/**
 * 导航分发。
 *
 * 两套形态互斥：窄屏用底部标签栏，其余用左侧浮动条。
 * 用 `v-if` 而不是 `display: none`——两套都是 `position: fixed` 的独立层，
 * 留着不渲染的那套只会平白多一层命中区域。
 */
const { isMobile } = storeToRefs(useDeviceStore());
</script>
