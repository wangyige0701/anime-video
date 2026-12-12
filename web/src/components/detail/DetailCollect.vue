<template>
	<!-- 图标按钮统一用 tooltip 而不是原生 `title`：原生提示的延迟与样式由系统决定，
	     和旁边 Bangumi 同步的浮层不是一个观感（详情页播放列表里的动作图标同理） -->
	<el-tooltip :content="label" placement="bottom" :show-after="300" :hide-after="0" :enterable="false">
		<button
			type="button"
			class="detail-collect"
			:class="{ 'is-collected': collected }"
			:aria-label="label"
			:aria-pressed="collected"
			@click="toggle"
		>
			<el-icon :size="17">
				<StarFilled v-if="collected" />
				<Star v-else />
			</el-icon>
		</button>
	</el-tooltip>
</template>

<script setup lang="ts">
import { Star, StarFilled } from '@element-plus/icons-vue';
import { useLibraryStore } from '@/stores/library';

/**
 * 详情页标题旁的收藏按钮。
 *
 * 收藏只存本机（`stores/library.ts`），不请求服务端，也不受设备权限限制：
 * 手机、只读设备同样能收藏自己看过的动画。状态直接读 store，
 * 点一下立刻变，写盘在后台完成。
 */
const props = defineProps<{
	/** 要收藏的系列 id；详情数据还没回来时是空串，此时按钮不响应 */
	seriesId: string;
}>();

const library = useLibraryStore();
const collected = computed(() => !!props.seriesId && library.isCollected(props.seriesId));
const label = computed(() => (collected.value ? '取消收藏' : '加入收藏'));

onMounted(() => void library.initialize());

async function toggle() {
	if (!props.seriesId) {
		return;
	}
	// 直接进详情页时全局初始化可能还没完成，先确保本地数据就位再改，
	// 否则这次写入会被随后到达的存储快照覆盖
	await library.initialize();
	const next = !collected.value;
	void library.toggleCollect(props.seriesId);
	ElMessage.success(next ? '已加入收藏' : '已取消收藏');
}
</script>

<style scoped lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;

.detail-collect {
	display: inline-flex;
	flex: none;
	align-items: center;
	justify-content: center;
	width: 30px;
	height: 30px;
	padding: 0;
	border: 1px solid map.get(token.$theme, 'l-2');
	border-radius: 50%;
	background: transparent;
	color: map.get(token.$theme, 'l-7');
	cursor: pointer;
	transition:
		color 0.18s ease,
		border-color 0.18s ease,
		background-color 0.18s ease;

	&:hover {
		color: map.get(token.$theme, 'l-9');
		border-color: map.get(token.$theme, 'l-4');
	}

	// 已收藏：主题色底色一步到位，比只换图标虚实更容易扫到
	&.is-collected {
		border-color: transparent;
		background: color-mix(in srgb, var(--theme) 78%, transparent);
		color: map.get(token.$theme, 'l-9');
	}
}
</style>
