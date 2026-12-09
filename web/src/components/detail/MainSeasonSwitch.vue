<template>
	<!-- 标题行里只留一个下拉：原来那排 chip 会铺满右侧，还把页头大标题重复一遍 -->
	<div v-if="visible" class="main-season-picker">
		<span class="label">主季</span>
		<el-select
			v-if="pickable"
			class="select"
			:model-value="mainSeasonId"
			:disabled="loading"
			placeholder="未设置"
			@change="onChange"
		>
			<el-option v-for="item in options" :key="item.id" :label="item.label" :value="item.id" />
		</el-select>
		<!--
			候选不足两个：没有下拉可给，但也不能什么都不显示。
			用户看到「这系列明明有好几季」却找不到入口，只会以为功能坏了；
			这里留一个灰掉的占位，悬停说明「怎样才能切」。
		-->
		<el-tooltip v-else placement="bottom" raw-content :content="hint">
			<span class="hint">暂不可切换</span>
		</el-tooltip>
	</div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { MainSeasonSource } from '@/utils/seasonProfile';
import { selectableMainSeasons } from '@/utils/seasonProfile';

/**
 * 主季切换：系列展示字段（标题/简介/日期/类型/状态）取自哪一季。
 *
 * 候选 = **本系列里有资料可投影的季**（`selectableMainSeasons()`），不要求绑定 Bangumi：
 * 季的资料可以来自同步，也可以是用户手填；绑定只决定「能不能再同步」。
 * 早先的口径是「只列已绑定条目的季」，而整个库里 42 个多季系列没有一季有绑定，
 * 等于把这个入口在所有页面上都关掉了。
 *
 * 候选不足两个时不给下拉，改为一个说明占位：只有一季的系列根本没得选，
 * 用户需要知道的是「缺的是绑定，还是这系列本来就只有一季」。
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
		seasons?: MainSeasonSource[];
		/** 当前主季 id；空串表示还没有主季（系列读自己的默认字段） */
		mainSeasonId?: string;
		/** 电脑形态且有管理权限；为假时整块不渲染 */
		editable?: boolean;
		loading?: boolean;
		/**
		 * 页面上能看到的季数（本系列 + 合并进来的其它系列）。
		 *
		 * 只用来决定「要不要解释为什么不能切」：页面上有第二块季面板、却没有下拉，
		 * 才是需要说明的时刻。单季系列多这一行只会变成噪音。
		 */
		totalSeasons?: number;
	}>(),
	{ seasons: () => [], mainSeasonId: '', editable: false, loading: false, totalSeasons: 0 },
);

const emit = defineEmits<{ (e: 'change', seasonId: string): void }>();

const options = computed(() =>
	selectableMainSeasons(props.seasons, props.mainSeasonId).map((season) => ({
		id: season.id,
		label: `第 ${season.sort} 季`,
	})),
);

const pickable = computed(() => options.value.length >= 2);

/** 页面上实际有几块季面板：父组件没传就按本系列的季算，避免忘记传就永远不提示 */
const shownSeasons = computed(() => Math.max(props.totalSeasons, props.seasons.length));

const visible = computed(() => props.editable && (pickable.value || shownSeasons.value >= 2));

/**
 * 悬停说明。
 *
 * 第一句按本系列的季数给结论：只有一季时「再填资料也没用」，读者不该以为补资料就能切换；
 * 页面上之所以会出现这个占位，往往是因为合并进来的季被当成了本系列的季（如
 * 「乡下大叔成为剑圣」：本季 1 个 + 另一个系列合并进来 1 个），所以最后一句专门点明归属。
 */
const hint = computed(() =>
	[
		props.seasons.length <= 1 ? '本系列目前只有 1 个季，没有可切换的对象。' : '',
		'标题、简介、日期、类型与状态都取自主季。',
		'本系列有 2 个以上季带资料（同步过 Bangumi 或手填过任一字段）时，这里会出现下拉。',
		'合并进来的季属于别的系列，不参与主季切换。',
	]
		.filter(Boolean)
		.join('<br>'),
);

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

	/**
	 * 不可切换时的占位。
	 *
	 * 刻意做成「输入框的样子」而不是一段小字：它占据的就是下拉将来出现的位置，
	 * 灰掉的框比一句浮动文案更能表达「这里本该有东西」。底色与描边跟全局输入框同一套
	 * （见 `assets/elements/input.scss`，那套值主题无关），高度与下拉的 30px 对齐。
	 */
	.hint {
		display: inline-flex;
		align-items: center;
		height: 30px;
		padding: 0 8px;
		border-radius: token.$radius-sm;
		background-color: rgba(0, 0, 0, 0.24);
		box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.12);
		color: token.$text-color-secondary;
		font-size: 0.75rem;
		line-height: 1;
		white-space: nowrap;
		cursor: help;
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
