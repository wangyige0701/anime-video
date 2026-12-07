<template>
	<el-config-provider :locale="zhCn">
		<el-drawer
			v-bind="props.drawerProps"
			:model-value="props.visible"
			@update:model-value="onVisibleChange"
			@closed="emit('closed')"
		>
			<component :is="props.component" v-bind="props.componentProps" />
		</el-drawer>
	</el-config-provider>
</template>

<script setup lang="ts">
import type { Component } from 'vue';
import zhCn from 'element-plus/es/locale/lang/zh-cn';

/**
 * 抽屉宿主。
 *
 * 与 `DialogHost` 同一套挂载方式（独立应用 + 挂到 body），只换容器：
 * el-drawer 没有 footer 插槽，页脚按钮由内容组件自己渲染，宿主因此更薄。
 *
 * 语言要单独配置一次：宿主不在 `App.vue` 的 `el-config-provider` 之下。
 */
const props = defineProps<{
	visible: boolean;
	component: Component;
	componentProps?: Record<string, unknown>;
	drawerProps?: Record<string, unknown>;
}>();

const emit = defineEmits<{
	(e: 'update:visible', visible: boolean): void;
	(e: 'closed'): void;
}>();

function onVisibleChange(visible: boolean) {
	emit('update:visible', visible);
}
</script>
