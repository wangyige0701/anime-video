<template>
	<SettingSection title="图片" hint="只影响这台设备上的图片显示，改动保存在本机、立即生效。" :meta="meta">
		<SettingField
			label="清晰度倍数"
			hint="压缩目标 = 海报基准宽 220 × 这个倍数，与容器宽度、屏幕像素密度都无关。调高更接近原图、生成的图更大；1x 最省，4x 已超出肉眼收益。"
		>
			<div class="slider">
				<el-slider
					v-model="ratio"
					class="el-slider--panel el-slider--with-marks"
					:min="ratioRange.min"
					:max="ratioRange.max"
					:step="ratioRange.step"
					:marks="ratioMarks"
				/>
			</div>
			<span class="value">{{ describeImagePixelRatio(imageSettings.pixelRatio) }}</span>
		</SettingField>
		<SettingField
			label="压缩阈值"
			hint="原图体积超过这个值才会压缩；低于阈值的图直接显示原图。下限 50 KB，避免把本来就不大的封面也重编码一遍。"
		>
			<div class="slider">
				<el-slider
					v-model="minKb"
					class="el-slider--panel el-slider--with-marks"
					:min="range.min"
					:max="range.max"
					:step="range.step"
					:marks="marks"
				/>
			</div>
			<div class="threshold">
				<el-input-number
					v-model="minKb"
					class="threshold-input"
					:min="range.min"
					:max="range.max"
					:step="range.step"
					:precision="0"
					:controls="false"
					:value-on-clear="minKb"
					@focus="selectAll"
					@click="selectAll"
				/>
				<span class="unit">KB</span>
			</div>
		</SettingField>
	</SettingSection>
</template>

<script setup lang="ts">
import { useImageSettingsStore } from '@/stores/imageSettings';
import {
	IMAGE_MIN_BYTES,
	IMAGE_PIXEL_RATIO,
	describeImageMinBytes,
	describeImagePixelRatio,
} from '@/utils/imageSettings';
import SettingField from './SettingField.vue';
import SettingSection from './SettingSection.vue';

/**
 * 图片压缩的两项设置。
 *
 * 压缩发生在浏览器里，规则是「按目标宽度定尺寸」而不是按原图乘固定比例：
 * 目标宽度 = 海报基准宽（220）× 清晰度倍数。所以大图会被压得很狠（1366 → 550），
 * 小图几乎不动（400 宽的封面没超出 25% 容差，原样保留）。阈值只决定「值不值得压」。
 *
 * 两个滑块都给了刻度（两端贴边、中间常用档）；阈值右侧的数字是输入框
 * （`controls=false`，平时就是一行数值，点进去全选后可精确输入）。
 */
const imageSettings = useImageSettingsStore();

/** 倍数滑块：单位倍，范围与步长都来自常量 */
const ratioRange = {
	min: IMAGE_PIXEL_RATIO.min,
	max: IMAGE_PIXEL_RATIO.max,
	step: IMAGE_PIXEL_RATIO.step,
};

const ratio = computed({
	get: () => imageSettings.pixelRatio,
	set: (value: number) => imageSettings.setPixelRatio(value),
});

/** 倍数刻度：1x / 2x / 3x / 4x，两端内收，理由同下方阈值刻度 */
const ratioMarks = {
	[ratioRange.min]: { label: '1x', style: { transform: 'translateX(0)' } },
	2: '2x',
	3: '3x',
	[ratioRange.max]: { label: '4x', style: { transform: 'translateX(-100%)' } },
};

/** 滑块以 KB 为单位；换算集中在这里，模板不写算术 */
const range = {
	min: IMAGE_MIN_BYTES.min / 1024,
	max: IMAGE_MIN_BYTES.max / 1024,
	step: IMAGE_MIN_BYTES.step / 1024,
};

const minKb = computed({
	get: () => Math.round(imageSettings.minBytes / 1024),
	set: (value: number | null | undefined) => {
		// 清空输入框时 el-input-number 会抛出 null：忽略即可，`value-on-clear` 已把它兜回当前值
		if (typeof value !== 'number' || !Number.isFinite(value)) {
			return;
		}
		imageSettings.setMinBytes(value * 1024);
	},
});

/**
 * 刻度：50 / 500 / 1000 / 2000（单位 KB，与右侧输入框的 KB 一致）。
 *
 * 标签只写数字：单位已经在同一行的输入框后面，每个刻度再带一次「KB」会把左端
 * 「50 KB」和「500 KB」挤到一起。两端标签要往内收，否则 `translate(-50%)` 会让
 * 首尾那颗刻度的一半文字跑到滑轨外面；`element-plus` 会把 `mark.style` 落到刻度
 * 文字上，所以这里直接改 `transform`。
 */
const marks = {
	[range.min]: { label: '50', style: { transform: 'translateX(0)' } },
	500: '500',
	1000: '1000',
	[range.max]: { label: '2000', style: { transform: 'translateX(-100%)' } },
};

const meta = computed(() => [
	{ label: '清晰度', value: describeImagePixelRatio(imageSettings.pixelRatio) },
	{ label: '压缩阈值', value: describeImageMinBytes(imageSettings.minBytes) },
]);

/**
 * 点进数值框就全选。
 *
 * 这是 4 位数字的小字段，用户点它就是为了「换一个数」：不全选的话光标落在哪一位
 * 就插在哪一位，`200` 后面敲 `1480` 会变成 `2001480` 并被上限夹成 2000。
 * click 与 focus 都绑：第一次点击靠 focus 生效，已聚焦后再点靠 click 生效。
 */
function selectAll(event: FocusEvent | MouseEvent) {
	const target = event.target;
	if (target instanceof HTMLInputElement) {
		target.select();
	}
}
</script>

<style scoped lang="scss">
@use '@/scss/token.scss' as token;
@use '@/scss/mixin/text.scss' as text;
@use 'sass:map';

/**
 * 刻度文字画在滑轨下方（绝对定位），需要额外行高，否则会压到下一行的说明文字上。
 */
.slider {
	flex: 1;
	min-width: 0;
	padding-bottom: 18px;
}

/**
 * 右侧数值：看起来是一行普通文本，点进去才变成输入框。
 *
 * 不加边框和底色，只在 hover / focus 时给一层浅底与描边——常驻输入框的外观会和
 * 整页「标签 + 数值」的排版割裂，也不值当为改一个数字一直摆个空框在那。
 */
.threshold {
	display: flex;
	flex: 0 0 auto;
	align-items: center;
	gap: 4px;
}

.threshold-input {
	width: 48px;

	:deep(.el-input) {
		--el-input-bg-color: transparent;
		--el-input-border-color: transparent;
		--el-input-hover-border-color: rgba(255, 255, 255, 0.2);
		--el-input-focus-border-color: #{map.get(token.$theme, 'l-7')};
		--el-input-height: 24px;
	}

	:deep(.el-input__wrapper) {
		padding: 0 4px;
		border-radius: token.$radius-sm;
		transition: background-color 0.18s ease;

		&:hover {
			background-color: rgba(255, 255, 255, 0.08);
		}
	}

	:deep(.el-input__inner) {
		@include text.text(0.8125rem, 1.5, map.get(token.$theme, 'l-9'));

		font-variant-numeric: tabular-nums;
		text-align: right;
	}
}

/**
 * 只读数值（清晰度倍数）。
 *
 * 宽度要和阈值那行的「输入框 + KB」一样（48 + 4 + 约 20），两行的滑块才会在同一个 x
 * 收尾、数值右对齐到同一条线；只按 40px 给会让第一行的滑轨比第二行长一截。
 */
.value {
	flex: 0 0 72px;

	@include text.text(0.8125rem, 1.5, map.get(token.$theme, 'l-9'));

	font-variant-numeric: tabular-nums;
	text-align: right;
}

.unit {
	@include text.text(0.8125rem, 1.5, map.get(token.$theme, 'l-9'));
}
</style>
