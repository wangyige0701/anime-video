<template>
	<div class="detail-types">
		<el-popover
			ref="popover"
			placement="bottom-start"
			trigger="click"
			:show-arrow="false"
			popper-class="detail-metadata-popover detail-types-popover"
			transition="popover-dropdown"
			:show-after="0"
			:hide-after="0"
			:disabled="series.typesRef || !editable"
			:width="350"
			:visible="status.visible"
			@update:visible="setVisible"
			@hide="updateTypes"
		>
			<template #reference>
				<div v-if="!selectedTypesNames.length" class="placeholder">选择类型</div>
				<div v-else class="types-container" :class="{ hover: status.visible }">
					<div v-for="name in selectedTypesNames" :key="name" class="type-selected-item">{{ name }}</div>
				</div>
			</template>

			<el-scrollbar max-height="240px">
				<div class="types">
					<div
						v-for="type in seriesTypes"
						:key="type.id"
						class="type-item"
						:class="{ selected: selectedTypes.includes(type.id) }"
						@click.stop="change(type.id)"
					>
						{{ type.name }}
					</div>
				</div>
			</el-scrollbar>
		</el-popover>
	</div>
</template>

<script setup lang="ts">
import type { EditableProfile } from '@/data/profile';
import { DETAIL_PROFILE } from '@/config/symbol';
import { seriesTypes } from '~shared/series-types';
import { useEditable } from '@/utils/permission';

const popover = useTemplateRef('popover');
const series = inject<ComputedRef<EditableProfile>>(DETAIL_PROFILE)!;
/** 类型属于系列元数据，手机与只读设备上只读：点开选择器改分类是管理端操作 */
const editable = useEditable();
const status = useVueStatusRef('visible');
/**
 * 弹层的显隐由 `status.visible` 管；组件只回传布尔值，
 * 这里翻译成 on/off，避免在组件里散落布尔赋值。
 */
function setVisible(value: boolean) {
	if (value) {
		status.onVisible();
		return;
	}
	status.offVisible();
}

const types = ref<number[]>([]);
const selectedTypes = ref<number[]>([]);
const selectedTypesNames = computed(
	() => types.value.map((type) => seriesTypes.find((t) => t.id === type)?.name).filter(Boolean) as string[],
);

watch(
	() => series.value.types,
	(newTypes) => {
		types.value = [...(newTypes || [])];
		selectedTypes.value = [...(newTypes || [])];
	},
	{ deep: true, immediate: true, flush: 'sync' },
);

function change(id: number) {
	if (selectedTypes.value.includes(id)) {
		selectedTypes.value = selectedTypes.value.filter((type) => type !== id);
	} else {
		selectedTypes.value.push(id);
	}
}

async function updateTypes() {
	if (isTypesSame()) {
		return;
	}
	popover.value?.hide();
	types.value = [...selectedTypes.value];
	try {
		await series.value.updateTypes(selectedTypes.value);
	} catch (error) {}
}

function isTypesSame() {
	const types = series.value.types || [];
	return selectedTypes.value.length === types.length && selectedTypes.value.every((type) => types.includes(type));
}
</script>

<style scoped lang="scss">
@use '@/scss/mixin/device.scss' as device;
@use 'sass:map';
@use './metadata.scss' as *;
@use '@/scss/token.scss' as token;

.detail-types {
	@include metadata-item;
	@include metadata-content;
	cursor: pointer;
	padding: 0;
	flex: 1;
	align-items: stretch;
}

.placeholder {
	@include metadata-placeholder;
	flex: 1;
}

.types-container {
	cursor: pointer;
	flex: 1;
	display: flex;
	flex-direction: row;
	flex-wrap: wrap;
	align-content: center;
	gap: 10px;
	padding: 10px;
	border-radius: 5px;
	transition: background-color 0.2s ease;
	transform: translateX(-10px);

	&:hover,
	&.hover {
		background-color: map.get(token.$theme, 'd-5');
	}
}

.type-selected-item {
	// 不允许压缩：窄屏一排放不下时应该换行，而不是把「漫画改」挤成「漫»
	flex: 0 0 auto;
	line-height: 1;
	font-size: 0.875rem;
	padding: 4px 8px;
	color: map.get(token.$theme, 'l-9');
	background-color: map.get(token.$theme, 'd-3');
	border: 1px solid map.get(token.$theme, 'l-2');
	border-radius: 5px;
}

.types {
	display: flex;
	flex-direction: row;
	flex-wrap: wrap;
	gap: 10px;
}

.type-item {
	cursor: pointer;
	padding: 4px 10px;
	line-height: 1;
	font-size: 0.875rem;
	color: map.get(token.$theme, 'l-8');
	background-color: transparent;
	border-radius: 5px;
	border: 1px solid map.get(token.$theme, 'd-3');
	transition:
		color 0.2s ease,
		background-color 0.2s ease,
		border-color 0.2s ease;

	&:hover {
		color: map.get(token.$theme, 'l-9');
		background-color: map.get(token.$theme, 'd-3');
		border-color: map.get(token.$theme, 'l-2');
	}

	&.selected {
		color: #fff;
		background-color: map.get(token.$theme, 'primary');
		border-color: map.get(token.$theme, 'l-5');
	}
}

/**
 * 窄屏：信息区只有 250px 宽，桌面那套 14px 字 + 10px 间距会把六个标签顶成三行。
 * 收一档字号与内边距，两行内放完；负位移在窄屏不需要，留着反而让首个标签贴边。
 */
@include device.mobile {
	.detail-types {
		cursor: default;
		// `align-items: stretch` 会让标签容器去撑满父级高度，而父级高度又等它决定，
		// 循环下来被 min-height 45px 定住——三个 chip 换行后直接溢出到下一行。
		// 改成 flex-start 打破循环，高度交给内容
		align-items: flex-start;
		min-height: 0;
	}

	.types-container {
		// 手机上不弹选择器，鼠标指针与悬停底色会让人以为能点
		cursor: default;
		gap: 6px;
		padding: 2px;
		transform: none;

		&:hover {
			background-color: transparent;
		}
	}

	.type-selected-item {
		padding: 3px 6px;
		font-size: 0.75rem;
	}
}
</style>
