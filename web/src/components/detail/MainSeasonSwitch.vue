<template>
	<!-- 标题行里只留一个入口：原来那排 chip 会铺满右侧，还把页头大标题重复一遍 -->
	<div v-if="visible" class="main-season-picker">
		<span class="label">主季</span>
		<!--
			用弹层列表而不是下拉：季标题常常很长（「XX 第二季」「OVA」「特别篇」），
			下拉框那 100 多像素只能显示开头几个字，选起来全靠猜。触发器只露当前标题的首段，
			点开的列表按内容宽度给足位置，长标题换行也能读完。
		-->
		<el-popover
			v-if="pickable"
			:visible="status.open"
			@update:visible="setOpen"
			placement="bottom-end"
			:width="264"
			:show-arrow="false"
			trigger="click"
			popper-class="main-season-popper"
		>
			<template #reference>
				<!-- 原生 title：这里必须是 el-popover reference 的唯一子元素，外面不能再包 tooltip -->
				<button type="button" class="trigger" :disabled="loading" :title="currentLabel">
					<span class="trigger-text">{{ currentLabel }}</span>
					<el-icon class="chevron" :size="12"><ArrowDown /></el-icon>
				</button>
			</template>
			<p class="list-hint">简介、日期、类型与状态取自这一季</p>
			<ul class="season-list">
				<li v-for="item in options" :key="item.id">
					<button
						type="button"
						class="season-option"
						:class="{ current: item.id === mainSeasonId }"
						:title="item.label"
						@click="choose(item.id)"
					>
						<span class="option-title">{{ item.label }}</span>
						<el-icon v-if="item.id === mainSeasonId" class="check" :size="14"><Check /></el-icon>
					</button>
				</li>
			</ul>
		</el-popover>
		<!--
			候选不足两个：没有列表可给，但也不能什么都不显示。
			用户看到「这系列明明有好几季」却找不到入口，只会以为功能坏了；
			这里留一个灰掉的占位，悬停说明「怎样才能切」。
		-->
		<el-tooltip v-else placement="bottom" raw-content :content="hint">
			<span class="hint">暂不可切换</span>
		</el-tooltip>
	</div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { ArrowDown, Check } from '@element-plus/icons-vue';
import type { MainSeasonSource } from '@/utils/seasonProfile';
import { mainSeasonOptions } from '@/utils/seasonProfile';

/**
 * 主季切换：系列资料里**简介 / 日期 / 类型 / 状态**取自哪一季。
 *
 * **标题不在其中**：系列标题与季标题互相独立，页头标题永远是系列自己的，编辑也只写系列
 * 自身。切换主季只改那四个字段，列表里因此也不必提「标题会/不会跟着变」。
 *
 * 候选 = 详情页上**有资料可投影的季**（`mainSeasonOptions()`），范围是本系列 + 合并成员系列：
 * 合并组的第二季往往是**另一个系列**（独立目录），不把它算进来，用户就会看到
 * 「明明两个季都在这页上，却说没有可切换的对象」。归属由服务端按 `mergedIds` 认，
 * 资料仍写回那一季自己的文件。
 *
 * 不要求绑定 Bangumi：季的资料可以来自同步，也可以是用户手填；绑定只决定「能不能再同步」。
 * 早先的口径是「只列已绑定条目的季」，而整个库里 42 个多季系列没有一季有绑定，
 * 等于把这个入口在所有页面上都关掉了。
 *
 * **不做成下拉框**：选项是季标题，常见的是「XX 第二季」「OVA」「特别篇」这种长文本，
 * 下拉框那点宽度只显示开头几个字，选起来靠猜。改成「触发器 + 弹层列表」：
 * 触发器露当前标题的首段（悬停看全名），列表按内容宽度给足位置、长标题换行。
 *
 * 候选不足两个时不给列表，改为一个说明占位：只有一季根本没得选，
 * 用户需要知道的是「缺的是资料，还是这页本来就只有一季」。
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
		/** 页面上能看到的全部季（本系列 + 合并成员），顺序即面板顺序 */
		seasons?: MainSeasonSource[];
		/** 当前主季 id；空串表示还没有主季（系列读自己的默认字段） */
		mainSeasonId?: string;
		/** 电脑形态且有管理权限；为假时整块不渲染 */
		editable?: boolean;
		loading?: boolean;
	}>(),
	{ seasons: () => [], mainSeasonId: '', editable: false, loading: false },
);

const emit = defineEmits<{ (e: 'change', seasonId: string): void }>();

const status = useVueStatusRef('open');

/** 弹层只回传布尔值，这里翻译成 on/off */
function setOpen(value: boolean) {
	if (value) {
		status.onOpen();
		return;
	}
	status.offOpen();
}

const options = computed(() => mainSeasonOptions(props.seasons, props.mainSeasonId));

const pickable = computed(() => options.value.length >= 2);

/** 触发器上显示当前主季的标题；没有主季时说明「未设置」 */
const currentLabel = computed(() => options.value.find((item) => item.id === props.mainSeasonId)?.label ?? '未设置');

/**
 * 页面上有几块季面板。
 *
 * 只用来决定「要不要解释为什么不能切」：页面上有第二块季面板、却没有入口，
 * 才是需要说明的时刻；单季系列多这一行只会变成噪音。
 */
const shownSeasons = computed(() => props.seasons.length);

const visible = computed(() => props.editable && (pickable.value || shownSeasons.value >= 2));

/** 悬停说明：讲清「资料是什么」「怎样才会出现入口」 */
const hint = computed(() =>
	[
		'简介、日期、类型与状态取自主季；标题不随主季变化。',
		'页面上有 2 个以上季带资料（同步过 Bangumi 或手填过任一字段）时，这里会出现入口。',
		'合并进来的季也能选。',
	].join('<br>'),
);

function choose(seasonId: string) {
	status.offOpen();
	if (seasonId !== props.mainSeasonId) {
		emit('change', seasonId);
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

	/**
	 * 触发器：只露当前季标题的首段。
	 *
	 * 与全局输入框同一套「近黑半透明 + 12% 白描边」（`assets/elements/input.scss`），
	 * 高度与旁边 32px 的「同步 Bangumi」按钮视觉齐平。
	 */
	.trigger {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		max-width: 148px;
		height: 30px;
		padding: 0 6px 0 8px;
		border: 0;
		border-radius: token.$radius-sm;
		background-color: rgba(0, 0, 0, 0.24);
		box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.12);
		color: token.$text-color-primary;
		font-size: 0.75rem;
		line-height: 1;
		white-space: nowrap;
		cursor: pointer;
		transition:
			background-color 0.2s ease,
			box-shadow 0.2s ease;

		&:hover {
			background-color: rgba(0, 0, 0, 0.32);
		}

		&:focus-visible {
			outline: 2px solid map.get(token.$theme, 'l-8');
			outline-offset: 2px;
		}

		&:disabled {
			cursor: default;
			opacity: 0.6;
		}

		.trigger-text {
			// 定宽 + 省略：长标题不把标题行挤爆，悬停由原生 title 给全名
			min-width: 0;
			overflow: hidden;
			text-overflow: ellipsis;
		}

		.chevron {
			flex: 0 0 auto;
			color: token.$text-color-secondary;
		}
	}

	/**
	 * 不可切换时的占位。
	 *
	 * 刻意做成「输入框的样子」而不是一段小字：它占据的就是入口将来出现的位置，
	 * 灰掉的框比一句浮动文案更能表达「这里本该有东西」。高度与触发器对齐。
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
 * 弹层内容。
 *
 * 弹层被 teleport 到 body，但内容元素仍带着本组件的 scope 标记，所以这些选择器
 * 不能挂在 `.main-season-picker` 下面（那时它已经不在祖先链里）。
 *
 * 表头只说明「哪四个字段来自这一季」：系列标题是独立的，写「资料取自这一季」会让人
 * 以为标题也会变。
 */
.list-hint {
	margin: 0 0 6px;
	padding: 0 8px 6px;
	border-bottom: 1px solid rgba(255, 255, 255, 0.08);
	color: map.get(token.$theme, 'l-7');
	font-size: 0.6875rem;
	letter-spacing: 0.02em;
	line-height: 1.6;
	white-space: nowrap;
}

.season-list {
	display: flex;
	flex-direction: column;
	gap: 2px;
	max-height: 280px;
	margin: 0;
	padding: 0;
	overflow: auto;
	list-style: none;
}

.season-option {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	width: 100%;
	padding: 6px 8px;
	border: 0;
	border-radius: token.$radius-sm;
	background: transparent;
	color: token.$text-color-regular;
	font-size: 0.8125rem;
	line-height: 1.35;
	text-align: left;
	cursor: pointer;
	transition: background-color 0.15s ease;

	&:hover {
		background-color: rgba(255, 255, 255, 0.08);
	}

	&:focus-visible {
		outline: 2px solid map.get(token.$theme, 'l-8');
		outline-offset: -2px;
	}

	// 当前主季：文字提亮 + 浅底，比只放一个勾更醒目
	&.current {
		background-color: rgba(255, 255, 255, 0.12);
		color: token.$text-color-primary;
	}

	// 标题可以很长（「XX 第二季」），换行而不是截断——列表存在的理由就是读全名
	.option-title {
		min-width: 0;
		white-space: normal;
		word-break: break-word;
	}

	.check {
		flex: 0 0 auto;
		color: map.get(token.$theme, 'primary');
	}
}

/**
 * 窄屏一律不渲染。
 *
 * `useEditable()` 在真机（非电脑形态）已经把它挡住，但调试时把浏览器拉窄到 390px，
 * 设备判定仍是 PC，控件会挤进标题行。样式再挡一层，与其它只在电脑上出现的操作一致。
 */
@include device.mobile {
	.main-season-picker {
		display: none;
	}
}
</style>

<style lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;

/**
 * 弹层本身（teleport 到 body）按 popper-class 覆盖 Element Plus 的默认亮色。
 *
 * 与 `SeriesCard` 的成员面板同一套做法：设置 CSS 变量而不只是 background，
 * 弹层的小箭头才会跟着换色（这里关掉了箭头，但保留变量以免主题切换时出亮边）。
 */
body .el-popover.el-popper.main-season-popper {
	--el-popover-bg-color: #{map.get(token.$theme, 'd-5')};
	--el-popover-border-color: #{map.get(token.$theme, 'l-3')};
	padding: 10px;
	border-color: var(--el-popover-border-color);
	background: var(--el-popover-bg-color);
	box-shadow: 0 10px 24px map.get(token.$theme, 'd-4');
}
</style>
