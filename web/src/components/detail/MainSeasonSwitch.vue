<template>
	<!-- 标题行里只留一个下拉：原来那排 chip 会铺满右侧，还把页头大标题重复一遍 -->
	<div v-if="visible" class="main-season-picker">
		<span class="label">主季</span>
		<el-select
			class="select"
			:model-value="mainSeasonId"
			:disabled="loading"
			placeholder="未设置"
			@change="onChange"
		>
			<el-option v-for="item in candidates" :key="item.id" :label="item.label" :value="item.id" />
		</el-select>
	</div>
</template>

<script setup lang="ts">
import { computed } from 'vue';

/**
 * 主季切换：系列展示字段（标题/简介/日期/类型/状态）取自哪一季。
 *
 * 只列**已绑定 Bangumi 条目**的季：切到一个没有数据源的季，详情页会立刻变成空资料。
 * 候选不足两个时整块不渲染 —— 唯一的那一季本来就是主季，没有可切换的东西。
 *
 * 选项名用「第 N 季」而不是季标题：季标题同步后会等于系列标题，拿它当选项名
 * 等于把标题行的大标题在右边再抄一遍，既占宽度又分不出是哪一季。
 *
 * 只在**电脑形态 + 有管理权限**的设备上出现（`useEditable()`）：手机与只读设备上
 * 系列资料本来就是只读的，也不存在「切换」的需求，连入口都不渲染。
 *
 * props 全部可选并带默认值：父组件的 `series.value` 首帧是空对象，
 * `seasons` / `mainSeasonId` 读到的是 undefined。必填 prop 会同时打出
 * 「Invalid prop: type check failed」和渲染期 `undefined.filter` 崩溃——
 * 数据没到时整块不渲染就够了，不需要让组件在中间态报错。
 */
const props = withDefaults(
	defineProps<{
		seasons?: Array<{ id: string; sort: number; subjectIds: number[] }>;
		/** 当前主季 id；空串表示还没有主季（系列读自己的默认字段） */
		mainSeasonId?: string;
		/** 电脑形态且有管理权限；为假时整块不渲染 */
		editable?: boolean;
		loading?: boolean;
	}>(),
	{ seasons: () => [], mainSeasonId: '', editable: false, loading: false },
);

const emit = defineEmits<{ (e: 'change', seasonId: string): void }>();

const candidates = computed(() =>
	props.seasons
		.filter((season) => season.subjectIds.length > 0)
		.map((season) => ({
			id: season.id,
			label: `第 ${season.sort} 季`,
		})),
);

const visible = computed(() => props.editable && candidates.value.length >= 2);

function onChange(value: string) {
	if (value !== props.mainSeasonId) {
		emit('change', value);
	}
}
</script>

<style scoped lang="scss">
@use 'sass:map';
@use '@/scss/mixin/device.scss' as device;
@use '@/scss/token.scss' as token;

.main-season-picker {
	// 宽度由自己决定，不跟标题抢剩余空间
	flex: 0 0 auto;
	// 标题行是 baseline 对齐：控件自己垂直居中，否则会被标题基线拽偏
	align-self: center;
	display: flex;
	flex-direction: row;
	align-items: center;
	gap: 6px;

	.label {
		color: map.get(token.$theme, 'l-8');
		font-size: 0.75rem;
		line-height: 1;
		white-space: nowrap;
	}

	.select {
		width: 106px;
		// 标题行里只有这一个下拉：30px 与旁边 32px 的「同步 Bangumi」按钮视觉齐平。
		// 只改这个局部变量，全局输入控件仍是 40px
		--el-component-size: 30px;
	}
}

/**
 * 窄屏一律不渲染。
 *
 * `useEditable()` 在真机（非电脑形态）已经把它挡住，但调试时把浏览器拉窄到 390px，
 * 设备判定仍是 PC，下拉会挤进标题行。样式再挡一层，与其它只在电脑上出现的操作一致。
 */
@include device.mobile {
	.main-season-picker {
		display: none;
	}
}
</style>
