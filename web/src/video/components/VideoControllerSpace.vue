<template>
	<el-space :size="size">
		<template v-for="vnode in render">
			<el-tooltip
				ref="tooltips"
				:content="vnode.props?.['data-tooltip'] || ''"
				:disabled="tooltipDisabled || (vnode.props?.['data-disabled'] ?? !vnode.props?.['data-tooltip'])"
				:placement="vnode.props?.['data-placement'] ?? 'top'"
				:append-to="props.tooltipContainer || 'body'"
				:hide-after="0"
				:show-after="300"
				:offset="25"
				:show-arrow="false"
				:fallback-placements="['top']"
				:popper-options="popperOptions"
			>
				<div class="tip-wrap">
					<component :is="vnode" />
				</div>
			</el-tooltip>
		</template>
	</el-space>
</template>

<script setup lang="ts">
import { Comment } from 'vue';
import { useCoarsePointer } from '@/utils/pointer';

const props = withDefaults(
	defineProps<{
		tooltipContainer?: HTMLElement | null;
		disabled?: boolean;
		/** 子项之间的间距，窄屏控制栏要靠它压缩 */
		size?: number;
	}>(),
	{
		disabled: false,
		size: 20,
	},
);

const slots = useSlots();
const tooltips = useTemplateRef('tooltips');
const popperOptions = { strategy: 'fixed' as const };

/**
 * 触屏上没有 hover，tooltip 只会在点击后闪一下再赖着不走；
 * 文案本身是快捷键提示，手机上也没有意义，索性整个不注册。
 */
const tooltipDisabled = computed(() => props.disabled || useCoarsePointer().value);

const render = computed(() => {
	if (!slots.default) {
		return [];
	}
	return slots.default().filter((node) => node.type !== Comment);
});

function updatePoppers() {
	tooltips.value?.forEach((tooltip) => tooltip?.updatePopper());
}

defineExpose({ updatePoppers });
</script>

<style scoped lang="scss">
.tip-wrap {
	display: inline-flex;
}
</style>
