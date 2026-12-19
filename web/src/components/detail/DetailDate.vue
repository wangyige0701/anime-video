<template>
	<div class="detail-date">
		<el-popover
			ref="popover"
			placement="bottom-start"
			trigger="click"
			:show-arrow="false"
			popper-class="detail-metadata-popover date-picker-popover"
			transition="popover-dropdown"
			:show-after="0"
			:hide-after="0"
			:disabled="series.dateRef || !editable"
			width="auto"
			:visible="status.visible"
			@update:visible="setVisible"
			@hide="updateDate"
		>
			<template #reference>
				<div v-if="isPlaceholder" class="placeholder">选择上线时间</div>
				<div v-else class="date-container" :class="{ hover: status.visible }">
					<span>{{ date[0] }} / {{ date[1]?.toString().padStart(2, '0') }}</span>
					<!-- 原生 title：按钮在 el-popover 的 reference 插槽里，reference 会被 ElOnlyChild
					     收成唯一元素，外面再包 tooltip 会让弹层拿不到触发元素 -->
					<el-button
						v-if="!status.visible && editable"
						class="reset"
						text
						@click.stop="removeDate"
						title="重置"
					>
						<el-icon :class="{ loading: status.loading }" size="1.2rem"><RefreshLeft /></el-icon>
					</el-button>
				</div>
			</template>

			<div class="date-selected">
				<el-date-picker-panel class="date-picker" type="month" v-model="bindDate" :default-time="void 0" />
			</div>
		</el-popover>
	</div>
</template>

<script setup lang="ts">
import type { EditableProfile } from '@/data/profile';
import { DETAIL_PROFILE } from '@/config/symbol';
import { useEditable } from '@/utils/permission';
import { isNumber } from '@wang-yige/utils';
import { toMonthDate } from '@/utils/date';
import { RefreshLeft } from '@element-plus/icons-vue';

const popover = useTemplateRef('popover');
const status = useVueStatusRef('loading', 'visible');
const series = inject<ComputedRef<EditableProfile>>(DETAIL_PROFILE)!;
const editable = useEditable();
/**
 * popover 的显隐由 `status.visible` 管；`update:visible` 只回传布尔值，
 * 这里翻译成 on/off 两个动作，避免在组件里散落布尔赋值。
 */
function setVisible(value: boolean) {
	if (value) {
		status.onVisible();
		return;
	}
	status.offVisible();
}
const date = ref<[number?, number?]>([]);
const isPlaceholder = computed(() => !isNumber(date.value[0]) || !isNumber(date.value[1]));
const bindDate = computed({
	get() {
		// 面板只认 Date：传 [年, 月] 元组会被解析成 Invalid Date，选中态与初始年月都会失效
		return toMonthDate(date.value);
	},
	set(newDate: Date) {
		date.value[0] = newDate.getFullYear();
		date.value[1] = newDate.getMonth() + 1;
	},
});

watch(
	() => series.value.date,
	(newDate) => {
		date.value = [...(newDate || [])];
	},
	{ deep: true, immediate: true, flush: 'sync' },
);

async function updateDate() {
	if (series.value.date[0] === date.value[0] && series.value.date[1] === date.value[1]) {
		return;
	}
	if (!isNumber(date.value[0]) || !isNumber(date.value[1])) {
		return;
	}
	popover.value?.hide();
	try {
		await series.value.updateDate(date.value[0], date.value[1]);
	} catch (error) {}
}

async function removeDate() {
	if (!series.value.date[0] && !series.value.date[1]) {
		return;
	}
	status.onLoading();
	try {
		await series.value.removeDate();
	} catch (error) {}
	status.offLoading();
}
</script>

<style scoped lang="scss">
@use '@/scss/mixin/device.scss' as device;
@use 'sass:map';
@use '@/scss/token.scss' as token;
@use './metadata.scss' as *;

.detail-date {
	@include metadata-item;
	@include metadata-content;
}

.placeholder {
	@include metadata-placeholder;
}

.date-container {
	cursor: pointer;
	display: inline-flex;
	flex-direction: row;
	flex-wrap: nowrap;
	align-items: center;
	font-size: 0.875rem;
	line-height: 1;
	transition: color 0.3s ease;
	&:hover,
	&.hover {
		color: map.get(token.$theme, 'l-5');
	}

	.reset {
		height: auto;
		padding: 0;
		margin-left: 20px;
		color: map.get(token.$theme, 'l-7');
		background-color: transparent;
		&:hover {
			color: map.get(token.$theme, 'l-9');
			background-color: transparent;
		}
		.loading {
			animation: reset-loading 0.5s linear infinite;
		}
		@keyframes reset-loading {
			to {
				transform: rotate(-360deg);
			}
		}
	}
}

.date-picker {
	--el-datepicker-border-color: transparent;
	--el-datepicker-inner-border-color: transparent;
	--el-datepicker-inrange-bg-color: transparent;
	--el-datepicker-inrange-hover-bg-color: transparent;
	--el-datepicker-bg-color: transparent;
	--el-border-color-lighter: transparent;
	--el-datepicker-icon-color: #{map.get(token.$theme, 'l-7')};
	--el-datepicker-text-color: #{map.get(token.$theme, 'l-7')};
	--el-datepicker-hover-text-color: #{map.get(token.$theme, 'l-9')};
	--el-datepicker-active-color: #{token.$text-color-primary};
	:deep(.el-date-picker__header-label) {
		color: map.get(token.$theme, 'l-9');
	}
	:deep(.el-picker-panel__content) {
		.today {
			.el-date-table-cell__text {
				color: var(--el-datepicker-text-color);
				font-weight: normal;
			}
		}
	}

	/**
	 * 选中月份 / 年份。
	 *
	 * Element Plus 的选中态是「底色 = --el-datepicker-active-color、文字 = 白」，
	 * 而这里把 active-color 设成了白色（输入框文字用色），只跟着变量走就是白底白字。
	 * 因此成对指定：主题最亮色做底、最深色做字，五个主题下都清楚。
	 */
	:deep(.el-month-table td.current:not(.disabled) .el-date-table-cell__text),
	:deep(.el-year-table td.current:not(.disabled) .el-date-table-cell__text) {
		color: map.get(token.$theme, 'd-9');
		background-color: map.get(token.$theme, 'l-9');
		font-weight: 500;
	}
}
/**
 * 窄屏：两列各约 92px，「2026 / 10」加 20px 间隔再加 19px 图标放不下，日期会折成两行。
 * 收紧间隔与字号，让年月保持一行。
 */
@include device.mobile {
	// 桌面给「标题 + 值」两行留的 45px 最小高度，在窄屏一行里是多余的空白
	.detail-date {
		min-height: 0;
		padding: 0;
		cursor: default;
	}

	.date-container {
		cursor: default;
		gap: 6px;
		// 与状态值同字号同字重；缩小标签后仍与上线时间标签同一行
		font-size: 0.8125rem;
		font-weight: 500;
		line-height: 1.25;
		color: map.get(token.$theme, 'l-8');
	}
}
</style>
<style lang="scss">
.date-picker-popover {
	padding: 0 !important;
}
</style>
