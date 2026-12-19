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
	 * 窄屏：竖线三列在 247px 里每列只剩 82px、再去掉 40px 内边距，
	 * 类型标签只能竖着一个个排，整块长到六行高。
	 *
	 * 改成三块各占一整行（状态、上线时间、类型），标签与值并排；
	 * 竖线在这么窄的格子之间只是噪音，一并去掉。
	 */
	@include device.mobile {
		flex-wrap: wrap;
		gap: 8px 10px;
		min-height: 0;
		// 窄屏每多 1px 横向空间，类型标签就可能多放一个：把左右内边距从 12 收到 10
		padding: 10px;

		.item {
			// 三块各占一整行：状态与上线时间的值有长有短，并排时总有一边被压窄
			flex: 1 1 100%;
			flex-direction: row;
			align-items: center;
			// 标签与值贴紧一点，省出的宽度留给类型标签换行判定
			gap: 4px;
			// 固定最小行高，标签（12px）与值（14px）才在同一条视平线上
			min-height: 24px;
			padding: 0;

			// 标签是「状态」「上线时间」这类短词，任何情况下都不该折行。
			// 颜色比桌面再退一档：值才是要读的信息，标签和值同色时整行糊成一片
			.title {
				line-height: 1;
				white-space: nowrap;
				color: map.get(token.$theme, 'l-6');
			}

			// 必须带上 `:not(:last-child)`：竖线本身的规则就写在这个选择器下，
			// 只写 `.item::after` 特异性低一档，去不掉
			&:not(:last-child)::after {
				display: none;
			}
		}

		.types {
			order: 2;
			flex-basis: 100%;
			// 标签移到标签行上方，类型 chip 能用满整行宽度：390 宽下从每行 3 个变成 4 个，
			// 行末不再剩一截却放不下下一个；标签与 chip 左对齐，读起来仍是一整块
			flex-direction: column;
			align-items: flex-start;
			gap: 4px;

			.title {
				padding-top: 0;
			}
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
