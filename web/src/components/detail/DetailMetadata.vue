<template>
	<div class="detail-metadata">
		<div class="types item" v-loading="series.typesRef">
			<div class="title">类型</div>
			<DetailTypes />
		</div>
		<div class="status item" v-loading="series.statusRef">
			<div class="title">状态</div>
			<DetailStatus />
		</div>
		<div class="date item" v-loading="series.dateRef">
			<div class="title">上线时间</div>
			<DetailDate />
		</div>
	</div>
</template>

<script setup lang="ts">
import type { EditableProfile } from '@/data/profile';
import { DETAIL_PROFILE } from '@/config/symbol';

const series = inject<ComputedRef<EditableProfile>>(DETAIL_PROFILE)!;
</script>

<style scoped lang="scss">
@use '@/scss/mixin/device.scss' as device;
@use 'sass:map';
@use '@/scss/token.scss' as token;

.detail-metadata {
	display: flex;
	flex-direction: row;
	flex-wrap: nowrap;
	width: 100%;
	min-height: 45px;
	border: 1px solid map.get(token.$theme, 'l-2');
	background-color: map.get(token.$theme, 'detail-metadata-bg');
	border-radius: 10px;
	.item {
		display: flex;
		flex-direction: column;
		gap: 5px;
		min-height: 100%;
		flex: 1;
		overflow: hidden;
		position: relative;
		padding: 10px 20px;
		&:not(:last-child) {
			&::after {
				content: '';
				display: inline-block;
				width: 1px;
				height: 60%;
				background-color: map.get(token.$theme, 'l-2');
				position: absolute;
				top: 50%;
				right: 0;
				transform: translate(-50%, -50%);
			}
		}
		.title {
			color: map.get(token.$theme, 'l-8');
			font-size: 0.75rem;
		}
	}

	/**
	 * 窄屏：采用成熟的番剧详情页「键值信息网格 + 胶囊标签」布局。
	 *
	 * 状态与上线时间并排两列，各自的标签在上、值在下，列宽对齐；
	 * 类型独占下一行，标题在上、标签在下，整块卡片宽度全部留给标签换行。
	 * 统一使用 12px 标签 / 13px 值，间距只有三档：标签到内容 6px、同行列距 10px、
	 * 行块之间 12px，不再出现各行字号与间距各不相同。
	 *
	 * 卡片左内边距保持 10px：390px 下标签可用宽 192px，首行能放下 4 个胶囊。
	 */
	@include device.mobile {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 12px 10px;
		min-height: 0;
		padding: 12px 10px;

		.item {
			flex: none;
			flex-direction: column;
			align-items: stretch;
			gap: 6px;
			min-height: 0;
			padding: 0;

			// 标签是固定的短词，不折行；比值的颜色退一档形成层级
			.title {
				color: map.get(token.$theme, 'l-6');
				font-size: 0.75rem;
				line-height: 1.2;
				white-space: nowrap;
			}

			// 必须带上 `:not(:last-child)`：竖线本身的规则就写在这个选择器下，
			// 只写 `.item::after` 特异性低一档，去不掉
			&:not(:last-child)::after {
				display: none;
			}
		}

		.status,
		.date {
			order: 1;
			min-width: 0;
		}

		.types {
			order: 2;
			grid-column: 1 / -1;
		}
	}
}
</style>
<style lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;
@use './metadata.scss' as *;

body .el-popover.el-popper.detail-metadata-popover {
	padding: 10px;
	border-color: #{map.get(token.$theme, 'l-3')};
	background: map.get(token.$theme, 'd-5');
	box-shadow: 0 0 10px map.get(token.$theme, 'd-4');
	margin-left: -15px;
	&.detail-types-popover {
		margin-left: -5px;
	}
}

@include popover-dropdown;
</style>
