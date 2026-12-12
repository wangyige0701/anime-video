<template>
	<SettingSection title="图片" hint="只影响这台设备上的图片显示，改动保存在本机、立即生效。" :meta="meta">
		<SettingField
			label="压缩阈值"
			hint="原图体积超过这个值才会压缩；低于阈值的图直接显示原图。下限 50 KB，避免把本来就不大的封面也重编码一遍。"
		>
			<el-slider v-model="minKb" class="el-slider--panel" :min="range.min" :max="range.max" :step="range.step" />
			<span class="value">{{ describeImageMinBytes(imageSettings.minBytes) }}</span>
		</SettingField>
	</SettingSection>
</template>

<script setup lang="ts">
import { useImageSettingsStore } from '@/stores/imageSettings';
import { IMAGE_MIN_BYTES, describeImageMinBytes } from '@/utils/imageSettings';
import SettingField from './SettingField.vue';
import SettingSection from './SettingSection.vue';

/**
 * 图片压缩阈值。
 *
 * 压缩发生在浏览器里：阈值只管「值不值得压」，压到多大由显示尺寸决定（见
 * `utils/imageCompress.ts`）。所以这里的文案不能写成「压缩到多少 KB」。
 */
const imageSettings = useImageSettingsStore();

/** 滑块以 KB 为单位；换算集中在这里，模板不写算术 */
const range = {
	min: IMAGE_MIN_BYTES.min / 1024,
	max: IMAGE_MIN_BYTES.max / 1024,
	step: IMAGE_MIN_BYTES.step / 1024,
};

const minKb = computed({
	get: () => Math.round(imageSettings.minBytes / 1024),
	set: (value: number) => imageSettings.setMinBytes(value * 1024),
});

const meta = computed(() => [{ label: '压缩阈值', value: describeImageMinBytes(imageSettings.minBytes) }]);
</script>

<style scoped lang="scss">
@use '@/scss/token.scss' as token;
@use '@/scss/mixin/text.scss' as text;
@use 'sass:map';

.value {
	flex: 0 0 60px;

	@include text.text(0.8125rem, 1.5, map.get(token.$theme, 'l-9'));

	font-variant-numeric: tabular-nums;
	text-align: right;
}
</style>
