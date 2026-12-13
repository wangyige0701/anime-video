<template>
	<div class="description">
		<!-- 编辑入口放在标题行，避免按钮跟随段落文本移动，长描述时也始终固定在标题旁 -->
		<div class="header">
			<span class="title">剧情简介</span>
			<!-- 进入编辑或保存中时隐藏入口，保存完成后再出现 -->
			<el-tooltip
				v-if="!status.editing && !status.modifyDescription && editable"
				content="编辑剧情简介"
				placement="bottom"
				:show-after="300"
				:hide-after="0"
				:enterable="false"
				:disabled="props.disabled"
			>
				<el-button class="edit" text size="small" :disabled="props.disabled" @click="editDescription">
					<el-icon size="inherit"><Edit /></el-icon>
				</el-button>
			</el-tooltip>
		</div>
		<!-- 没有简介时不留一块空白：标题与编辑入口还在，点编辑可以直接写 -->
		<div
			v-if="props.profile.description || status.editing"
			ref="bodyRef"
			class="body"
			:class="{ collapsed: status.collapsed && !status.editing }"
		>
			<TextEditor
				ref="editorRef"
				:editing="status.editing"
				@update:editing="setEditing"
				:value="props.profile.description"
				:loading="status.modifyDescription"
				:disabled="props.disabled || !editable"
				:hide-edit-icon="status.editing || status.modifyDescription"
				@blur="endEditDescription"
			/>
		</div>
		<!-- 长简介默认收起：桌面与手机同一套，展开后按钮文字变成「收起」 -->
		<button
			v-if="status.needsToggle && !status.editing"
			type="button"
			class="toggle"
			:aria-expanded="!status.collapsed"
			@click="status.toggleCollapsed()"
		>
			{{ status.collapsed ? '展开全部' : '收起' }}
		</button>
	</div>
</template>

<script setup lang="ts">
import type { DescriptionTarget } from '@/data/profile';
import { useResizeObserver } from '@vueuse/core';
import { Edit } from '@element-plus/icons-vue';
import { useEditable } from '@/utils/permission';

/**
 * 只依赖「读简介 / 提交简介」两项能力：系列详情页与季详情页共用这一个组件，
 * 写入目标不同，但排版、折叠与编辑交互完全一致。
 */
const props = defineProps<{
	profile: DescriptionTarget;
	disabled: boolean;
}>();

const status = useVueStatusRef('modifyDescription', 'editing', 'collapsed', 'needsToggle');
/** 简介编辑是写操作：手机与只读设备上只读 */
const editable = useEditable();
/**
 * 编辑器是否处于编辑态，由 TextEditor 的 `update:editing` 回传。
 * 只回传布尔值，这里翻译成 on/off。
 */
function setEditing(value: boolean) {
	if (value) {
		status.onEditing();
		return;
	}
	status.offEditing();
}
/** 编辑器实例，仅用于从标题旁的按钮触发编辑 */
const editorRef = useTemplateRef('editorRef');

/**
 * 长简介折叠。
 *
 * 简介常常有整块长，展开着会把剧集列表顶到两屏之外；桌面信息列虽宽，一段长文
 * 也会把季列表挤到首屏下面。超过 6 行就收起，给出「展开全部」。
 *
 * 折叠高度按实际行高算，不写死 px：两段文字的行高来自 `TextEditor`，
 * 写死会在字号变化时露出半行。
 */
const bodyRef = useTemplateRef('bodyRef');
const COLLAPSE_LINES = 6;

/**
 * 重新测量。
 *
 * `reset` 为 true 是「这段内容第一次出现」（挂载、换系列），按结果决定收不收；
 * 为 false 是宽度变化导致的复测——此时不能把用户手动展开的内容又收回去，
 * 只在「其实放得下」时强制展开，避免留着 max-height 却没有按钮可以点开。
 */
function measure(reset = false) {
	const element = bodyRef.value;
	if (!element) {
		return;
	}
	/*
	 * 行高不能读 `getComputedStyle`：`.body` 只是包裹层，`line-height` 是 `normal`，
	 * 拿到的是字符串「normal」，`parseFloat` 得 NaN、退回猜测值。实际 27px 行高按 22px 裁，
	 * 正好切在第六行中间，截断处会露出半行字。
	 *
	 * 用文本行框直接量：`getClientRects()` 一行一个矩形，相邻两行顶边差就是真实行高。
	 */
	const text = element.querySelector('.content') ?? element;
	const lineHeight = measureLineHeight(text);
	if (lineHeight <= 0) {
		return;
	}
	// 向下取整到整行：`27.17 × 6 = 163.02` 取 163 仍会差出半个像素，floor 后一定不切字
	const limit = Math.floor(lineHeight) * COLLAPSE_LINES;
	element.style.setProperty('--collapse-height', `${limit}px`);
	// 折叠时 `scrollHeight` 仍是内容全高（overflow 不影响它），不用先展开再量
	if (element.scrollHeight > limit + 2) {
		status.onNeedsToggle();
	} else {
		status.offNeedsToggle();
	}
	if (!status.needsToggle) {
		status.offCollapsed();
		return;
	}
	if (reset) {
		status.onCollapsed();
	}
}

/**
 * 实测单行高度。
 *
 * 一个行框常被拆成多个矩形（中英混排、换行符、行内标签都会切），
 * 直接拿前两个矩形相减会得到 0——`measure()` 会因此提前返回，
 * 折叠整个失效。先按 `top` 聚类成行，再取相邻行的间距；
 * 只有一行时退回矩形高度（它小于行高，但单行内容本来也不需要裁剪）。
 */
function measureLineHeight(target: Element) {
	const range = document.createRange();
	range.selectNodeContents(target);
	const rects = Array.from(range.getClientRects()).filter((rect) => rect.height > 0);
	range.detach?.();
	if (rects.length === 0) {
		return 0;
	}
	const tops: number[] = [];
	for (const rect of rects) {
		// 2px 容差：同一行的片段会有亚像素差，行与行的间距是二十几像素
		if (!tops.some((top) => Math.abs(top - rect.top) < 2)) {
			tops.push(rect.top);
		}
	}
	tops.sort((a, b) => a - b);
	if (tops.length >= 2) {
		return tops[1]! - tops[0]!;
	}
	return Math.max(...rects.map((rect) => rect.height));
}

onMounted(() => {
	void nextTick(() => measure(true));
});

/**
 * 宽度变化要重新判定。
 *
 * 桌面窗口能自由缩放，同一段文字在宽列里 5 行、窄一点就 8 行；不重测会出现
 * 「明明超出却不收起」或「收起了其实放得下」。只认宽度：折叠本身会改高度，
 * 监听高度会自己触发自己。
 */
let lastWidth = 0;
useResizeObserver(bodyRef, (entries) => {
	const width = entries[0]?.contentRect.width ?? 0;
	if (width === lastWidth) {
		return;
	}
	lastWidth = width;
	void nextTick(measure);
});

// 切换系列后描述变了，重新判断是否值得折叠（先展开再量自然高度）
watch(
	() => props.profile.description,
	() => {
		status.offCollapsed();
		void nextTick(() => measure(true));
	},
);

function editDescription() {
	if (status.editing) {
		return;
	}
	void editorRef.value?.edit();
}

/**
 * 提交描述。
 *
 * 空描述是合法状态（表示清空），不做非空拦截；去掉首尾空白后交给数据层，
 * 失败回滚由 `updateDescription()` 统一处理。
 */
async function endEditDescription(value: string) {
	status.onModifyDescription();
	await props.profile.updateDescription(value.trim());
	status.offModifyDescription();
}
</script>

<style scoped lang="scss">
@use '@/scss/mixin/device.scss' as device;
@use 'sass:map';
@use '@/scss/token.scss' as token;

.description {
	display: flex;
	flex-direction: column;
	gap: 6px;
	color: map.get(token.$theme, 'l-9');
	.header {
		display: flex;
		flex-direction: row;
		flex-wrap: nowrap;
		align-items: center;
		gap: 4px;
	}
	.title {
		color: map.get(token.$theme, 'l-8');
		font-size: 0.75rem;
	}
	.edit {
		height: auto;
		padding: 2px;
		color: map.get(token.$theme, 'l-7');
		background-color: transparent;
		&:hover {
			color: map.get(token.$theme, 'l-9');
			background-color: transparent;
		}
	}

	.body {
		position: relative;

		// 超长时裁到 6 行；高度由脚本按实测行高写入，桌面与手机共用
		&.collapsed {
			max-height: var(--collapse-height, 8.4em);
			overflow: hidden;
		}
	}

	/**
	 * 展开/收起。桌面与手机同一套交互：长简介默认收起，点开才占满。
	 *
	 * 视觉上是一条低对比的文字链，不抢标题与元数据；hover/focus 才提亮。
	 */
	.toggle {
		display: inline-flex;
		align-self: flex-start;
		align-items: center;
		padding: 4px 0;
		border: 0;
		background: transparent;
		color: map.get(token.$theme, 'l-7');
		font-family: inherit;
		font-size: 0.75rem;
		line-height: 1;
		cursor: pointer;
		transition: color 0.2s ease;

		&:hover,
		&:focus-visible,
		&:active {
			color: map.get(token.$theme, 'l-9');
		}
	}

	@include device.coarse-pointer {
		// 触屏的 hover 会一直粘住：点完之后按钮停在亮色，看起来像还在被按着
		.toggle:hover {
			color: map.get(token.$theme, 'l-7');
		}
	}

	@include device.mobile {
		.toggle {
			// 20px 高的文字链在手机上太难点，抬到 32px 的整行点击区
			min-height: 32px;
			padding: 0;
		}
	}
}
</style>
