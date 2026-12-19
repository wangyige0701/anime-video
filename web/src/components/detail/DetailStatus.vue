<template>
	<div class="detail-status">
		<el-popover
			ref="popover"
			placement="bottom-start"
			trigger="click"
			:show-arrow="false"
			effect="dark"
			popper-class="detail-metadata-popover"
			transition="popover-dropdown"
			:show-after="0"
			:hide-after="0"
			:disabled="series.statusRef || !editable"
			v-model:visible="visible"
		>
			<template #reference>
				<div v-if="!statusName" class="placeholder">选择状态</div>
				<div v-else class="status-container" :class="[statusClass(currentStatus), visible ? 'hover' : '']">
					<span>{{ statusName }}</span>
					<!-- 原生 title：按钮在 el-popover 的 reference 插槽里，外包 tooltip 会破坏唯一触发元素 -->
					<el-button v-if="!visible && editable" text class="del-btn" @click.stop="removeStatus" title="删除">
						<template #icon>
							<el-icon size="1.1rem"><CircleCloseFilled /></el-icon>
						</template>
					</el-button>
				</div>
			</template>

			<div class="status">
				<div
					v-for="item in detailStatuses"
					:key="item.id"
					:class="statusClass(item.id)"
					class="status-item"
					:disabled="currentStatus === item.id"
					@click.stop="updateStatus(item.id)"
				>
					{{ item.name }}
				</div>
			</div>
		</el-popover>
	</div>
</template>

<script setup lang="ts">
import type { EditableProfile } from '@/data/profile';
import { DETAIL_PROFILE } from '@/config/symbol';
import { useEditable } from '@/utils/permission';
import { writableSeriesStatus } from '~shared/series-status';
import { CircleCloseFilled } from '@element-plus/icons-vue';

const popover = useTemplateRef('popover');
const detailStatuses = writableSeriesStatus;
const series = inject<ComputedRef<EditableProfile>>(DETAIL_PROFILE)!;
/** 状态同样只读：手机上误触会把整季标成「已完结」之类 */
const editable = useEditable();
/** 弹层显隐：只有一个布尔、且只由 `v-model:visible` 驱动，用 `ref` 比状态引用更直接 */
const visible = ref(false);

const currentStatus = ref(series.value.status);
const statusName = computed(() => detailStatuses.find((item) => item.id === currentStatus.value)?.name);

watch(
	() => series.value.status,
	(newStatus) => {
		currentStatus.value = newStatus;
	},
	{ flush: 'sync' },
);

function statusClass(id?: number) {
	return id ? `status-id-${id}` : '';
}

async function updateStatus(value: number) {
	if (currentStatus.value === value) {
		return;
	}
	popover.value?.hide();
	currentStatus.value = value;
	try {
		await series.value.updateStatus(value);
	} catch (error) {}
}

async function removeStatus() {
	popover.value?.hide();
	currentStatus.value = 0;
	try {
		await series.value.removeStatus();
	} catch (error) {}
}
</script>

<style scoped lang="scss">
@use '@/scss/mixin/device.scss' as device;
@use 'sass:color';
@use '@/scss/token.scss' as token;
@use './metadata.scss' as *;

$ongoing-color: #75d69c;
$completed-color: #b8c0cc;
$unaired-color: #f0bb72;

@mixin colors {
	--ongoing-color: #{$ongoing-color};
	--ongoing-color-hover: #{color.change($ongoing-color, $alpha: 0.15)};
	--ongoing-bg-color: #{color.change($ongoing-color, $alpha: 0.12)};
	--ongoing-border-color: #{color.change($ongoing-color, $alpha: 0.35)};
	--completed-color: #{$completed-color};
	--completed-color-hover: #{color.change($completed-color, $alpha: 0.15)};
	--completed-bg-color: #{color.change($completed-color, $alpha: 0.12)};
	--completed-border-color: #{color.change($completed-color, $alpha: 0.35)};
	--unaired-color: #{$unaired-color};
	--unaired-color-hover: #{color.change($unaired-color, $alpha: 0.15)};
	--unaired-bg-color: #{color.change($unaired-color, $alpha: 0.12)};
	--unaired-border-color: #{color.change($unaired-color, $alpha: 0.35)};
}

.detail-status {
	@include colors;
	@include metadata-item;
	@include metadata-content;
}

.placeholder {
	@include metadata-placeholder;
}

.status-container {
	cursor: pointer;
	display: inline-flex;
	padding: 6px 12px;
	border-radius: 5px;
	background-color: var(--bg-color);
	border: 1px solid var(--border-color);
	color: var(--color);
	font-size: 0.875rem;
	line-height: 1;
	white-space: nowrap;
	transition: background-color 0.3s ease;
	position: relative;
	&.status-id-2 {
		--color: var(--ongoing-color);
		--bg-color: var(--ongoing-bg-color);
		--border-color: var(--ongoing-border-color);
	}
	&.status-id-3 {
		--color: var(--completed-color);
		--bg-color: var(--completed-bg-color);
		--border-color: var(--completed-border-color);
	}
	&.status-id-4 {
		--color: var(--unaired-color);
		--bg-color: var(--unaired-bg-color);
		--border-color: var(--unaired-border-color);
	}
	&:hover,
	&.hover {
		background-color: var(--border-color);
	}
	.del-btn {
		--el-fill-color-light: var(--bg-color);
		height: auto;
		padding: 0;
		position: absolute;
		top: 0;
		right: 0;
		transform: translate(35%, -35%);
		background-color: var(--bg-color);
		border-radius: 50%;
		opacity: 0;
		&:hover {
			opacity: 0.8 !important;
		}
	}
	&:hover .del-btn {
		opacity: 1;
	}

	/**
	 * 没有悬停能力的设备上常显。
	 *
	 * 手机与只读设备上删除按钮不渲染（模板由 `editable` 控制），这条是给触屏电脑的：
	 * 只靠 hover 显示的话，这个状态永远删不掉。
	 */
	@include device.coarse-pointer {
		.del-btn {
			opacity: 1;
		}
	}
}

.status {
	@include colors;
}

.status-item {
	cursor: pointer;
	padding: 10px 5px;
	display: flex;
	align-items: center;
	color: var(--color);
	line-height: 1;
	font-size: 0.875rem;
	border-radius: 5px;
	transition:
		background-color 0.3s ease,
		opacity 0.3s ease;
	&.status-id-2 {
		--color: var(--ongoing-color);
		--hover-color: var(--ongoing-color-hover);
	}
	&.status-id-3 {
		--color: var(--completed-color);
		--hover-color: var(--completed-color-hover);
	}
	&.status-id-4 {
		--color: var(--unaired-color);
		--hover-color: var(--unaired-color-hover);
	}
	&::before {
		content: '';
		display: inline-block;
		width: 8px;
		height: 8px;
		border-radius: 50%;
		margin-right: 10px;
		background-color: var(--color);
	}
	&:not([disabled='true']):hover {
		background-color: var(--hover-color);
	}
	&[disabled='true'] {
		cursor: not-allowed;
		&:hover {
			opacity: 0.6;
		}
	}
}

/**
 * 窄屏：删除按钮从胶囊右上角挪到行尾。
 *
 * 桌面靠悬停才露出，浮在角上不碍事；触屏是常显的，压在「连载中」胶囊右上角
 * 会像一颗脏点。状态列只有 92px 宽，静态排在文字后面刚好放得下。
 */
@include device.mobile {
	// `metadata-content` 的 45px 最小高度是给桌面「标题 + 值」两行用的，
	// 窄屏标签与值并排后只剩一行，这 45px 会把胶囊撑得比文字高一大截
	.detail-status {
		min-height: 0;
		padding: 0;
		cursor: default;
	}

	.status-container {
		// 手机端不套胶囊：与上线时间、类型标签统一成 13px/500 的值字号与字重
		align-items: center;
		padding: 0;
		border: 0;
		background: none;
		font-size: 0.8125rem;
		font-weight: 500;
		line-height: 1.25;
		// 删除按钮在手机与只读设备上不渲染（见模板的 editable），这里也不再需要为它留定位
		cursor: default;
	}
}
</style>
