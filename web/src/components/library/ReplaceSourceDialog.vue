<template>
	<div class="replace-source">
		<p class="hint">{{ hintText }}</p>

		<el-empty v-if="!props.candidates.length" description="这一季还没有其它文件可选" :image-size="72" />

		<el-scrollbar v-else max-height="260px">
			<div class="list">
				<button
					v-for="candidate in props.candidates"
					:key="candidate.name"
					type="button"
					class="item"
					:class="{ picked: candidate.name === selected }"
					@click="select(candidate.name)"
				>
					<span class="name">{{ candidate.name }}</span>
					<span v-if="candidate.title" class="title">{{ candidate.title }}</span>
				</button>
			</div>
		</el-scrollbar>
	</div>
</template>

<script setup lang="ts">
import type { DialogManager } from '@/utils/dialog';

/**
 * 「用本季已有文件换源」的选择面板。
 *
 * 外部下载器把文件丢进季目录后，它只会以「多出一集」的形式出现；用户要做的不是
 * 重新上传（等于再拷一份），而是把这个文件指定成目标集的片源。这里只负责选，
 * 换源的搬迁、旧文件回收与 id 迁移都在服务端完成。
 *
 * 默认不选中任何一项：误点「替换」会把不相干的集换掉，必须让用户明确挑一个。
 */
const props = defineProps<{
	dialog: DialogManager<{ name: string }>;
	/** 目标集当前的文件名，文案里用它讲清「替换谁」 */
	targetName: string;
	/** 可选的季内文件：文件名 + 集标题（标题可能就是文件名，去重由调用方做） */
	candidates: Array<{ name: string; title: string }>;
}>();

const selected = ref('');

/**
 * 说明文案。
 *
 * 模板里直接换行写长句会在折行处折出一个空格（「排序与 特别篇」），
 * 文案统一在 computed 里拼好，组件只负责渲染。
 */
const hintText = computed(
	() =>
		`用这一季目录里已有的文件替换「${props.targetName}」。` +
		'旧文件会移入回收目录，集的标题、排序与特别篇标记保持不变，播放记录跟着迁移。',
);

function select(name: string) {
	selected.value = name;
}

/** 没有选中时禁用「替换」：按钮要能说明「还差一步」，而不是点了没反应 */
watch(
	selected,
	() => {
		props.dialog.setButtons([
			{ key: 'cancel', content: '取消', onClick: () => props.dialog.cancel() },
			{
				key: 'confirm',
				content: '替换',
				type: 'primary',
				disabled: !selected.value,
				onClick: () => props.dialog.confirm({ name: selected.value }),
			},
		]);
	},
	{ immediate: true },
);
</script>

<style scoped lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;
@use '@/scss/mixin/text.scss' as text;

.hint {
	margin: 0 0 10px;
	@include text.text(0.8125rem, 1.6, map.get(token.$theme, 'l-7'));
}

.list {
	display: flex;
	flex-direction: column;
	gap: 6px;
	padding-right: 6px;
}

.item {
	display: flex;
	flex-direction: column;
	gap: 2px;
	min-width: 0;
	padding: 8px 12px;
	border: 1px solid transparent;
	border-radius: 8px;
	background-color: map.get(token.$theme, 'd-5');
	text-align: left;
	cursor: pointer;
	transition:
		border-color 0.15s ease,
		background-color 0.15s ease;

	&:hover {
		background-color: map.get(token.$theme, 'd-3');
	}

	&.picked {
		border-color: map.get(token.$theme, 'primary');
		background-color: map.get(token.$theme, 'd-3');
	}
}

.name {
	min-width: 0;
	@include text.text(0.8125rem, 1.5, map.get(token.$theme, 'l-9'));
	// 下载器给的文件名常常又长又带方括号，换行显示全名才能分清两个版本
	overflow-wrap: anywhere;
}

.title {
	min-width: 0;
	@include text.text(0.75rem, 1.5, map.get(token.$theme, 'l-6'));
	overflow-wrap: anywhere;
}
</style>
