<template>
	<div v-if="visible" class="main-season-switch">
		<span class="label">主季</span>
		<div class="chips">
			<button
				v-for="season in candidates"
				:key="season.id"
				class="chip"
				:class="{ active: season.id === mainSeasonId }"
				:disabled="disabled"
				:title="season.id === mainSeasonId ? '系列资料当前取自这一季' : `切换到「${season.title}」`"
				@click="emit('change', season.id)"
			>
				{{ season.title }}
			</button>
		</div>
		<span v-if="loading" class="loading">切换中…</span>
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
 * 只在**电脑形态 + 有管理权限**的设备上出现（`useEditable()`）：这排 chip 会占一整行，
 * 窄屏会把标题与海报挤变形；手机与只读设备上系列资料本来就是只读的，
 * 也不存在「切换」的需求，连入口都不渲染。
 */
/**
 * 全部声明为可选并给默认值：父组件的 `series.value` 首帧是空对象，
 * `seasons` / `mainSeasonId` 读到的是 undefined。必填 prop 会同时打出
 * 「Invalid prop: type check failed」和渲染期 `undefined.filter` 崩溃——
 * 数据没到时整块不渲染就够了，不需要让组件在中间态报错。
 */
const props = withDefaults(
	defineProps<{
		seasons?: Array<{ id: string; title: string; subjectIds: number[] }>;
		/** 当前主季 id；空串表示还没有主季（系列读自己的默认字段） */
		mainSeasonId?: string;
		/** 电脑形态且有管理权限；为假时整块不渲染 */
		editable?: boolean;
		loading?: boolean;
	}>(),
	{ seasons: () => [], mainSeasonId: '', editable: false, loading: false },
);

const emit = defineEmits<{ (e: 'change', seasonId: string): void }>();

const candidates = computed(() => props.seasons.filter((season) => season.subjectIds.length > 0));

const visible = computed(() => props.editable && candidates.value.length >= 2);

const disabled = computed(() => props.loading);
</script>

<style scoped lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;

.main-season-switch {
	display: flex;
	flex-direction: row;
	align-items: center;
	flex-wrap: wrap;
	gap: 8px;
	margin-bottom: 10px;

	.label {
		color: map.get(token.$theme, 'l-8');
		font-size: 0.75rem;
		line-height: 1;
	}

	.chips {
		display: flex;
		flex-direction: row;
		flex-wrap: wrap;
		gap: 6px;
	}

	.chip {
		max-width: 200px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		padding: 4px 10px;
		border-radius: 999px;
		border: 1px solid map.get(token.$theme, 'd-1');
		background-color: transparent;
		color: map.get(token.$theme, 'l-9');
		font-size: 0.75rem;
		line-height: 1.4;
		cursor: pointer;
		transition:
			border-color 0.15s,
			color 0.15s;

		&:hover:not(:disabled) {
			border-color: map.get(token.$theme, 'l-7');
		}

		&.active {
			border-color: map.get(token.$theme, 'primary');
			color: map.get(token.$theme, 'primary');
			cursor: default;
		}

		&:disabled {
			cursor: not-allowed;
			opacity: 0.6;
		}
	}

	.loading {
		color: map.get(token.$theme, 'l-8');
		font-size: 0.75rem;
	}
}
</style>
