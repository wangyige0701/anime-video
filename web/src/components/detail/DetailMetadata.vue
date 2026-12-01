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
import { DETAIL_SERIES_DATA } from '@/config/symbol';
import { Series } from '@/data/series';

const series = inject<ComputedRef<Series>>(DETAIL_SERIES_DATA)!;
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
	 * 窄屏：竖线三列在 247px 里每列只剩 82px、再去掉 40px 内边距，
	 * 类型标签只能竖着一个个排，整块长到六行高。
	 *
	 * 改成两行：状态与上线时间并排一行，类型独占一行横向铺开；
	 * 竖线在这么窄的格子之间只是噪音，一并去掉。
	 */
	@include device.mobile {
		flex-wrap: wrap;
		gap: 10px;
		min-height: 0;
		padding: 12px;

		.item {
			flex: 1 1 calc(50% - 5px);
			min-height: 0;
			padding: 0;

			// 必须带上 `:not(:last-child)`：竖线本身的规则就写在这个选择器下，
			// 只写 `.item::after` 特异性低一档，去不掉
			&:not(:last-child)::after {
				display: none;
			}
		}

		.types {
			flex-basis: 100%;
			order: 2;
		}

		.status,
		.date {
			order: 1;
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
