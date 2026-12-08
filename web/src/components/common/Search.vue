<template>
	<div class="search-wrapper">
		<el-input
			class="search"
			placeholder="搜索动画名或简介"
			v-model="keyword"
			:prefix-icon="SearchIcon"
			clearable
			@keydown.enter="handleSearch"
			@input="input"
			@compositionstart="status.onComposing()"
			@compositionend="status.offComposing()"
		></el-input>
	</div>
</template>

<script setup lang="ts">
import router from '@/router';
import { Search as SearchIcon } from '@element-plus/icons-vue';
import { debounce } from '@wang-yige/utils';
import { WebRoute } from '~shared/web-route-config';
import { planSearchNavigation } from '@/utils/search';

const status = useVueStatusRef('composing');
const keyword = ref('');

// 搜索页的关键词在路径参数上；直接访问、前进后退或刷新时同步回输入框
const routeKeyword = computed(() => {
	const params = router.currentRoute.value.params as Record<string, string | string[] | undefined>;
	const value = params.keyword;
	return typeof value === 'string' ? value : '';
});
watch(
	routeKeyword,
	(value) => {
		keyword.value = value;
	},
	{ immediate: true },
);

/**
 * 进入搜索结果页。
 *
 * 具体用 push 还是 replace 由 `planSearchNavigation()` 决定，
 * 组件只负责把计划翻译成路由调用。
 */
async function toSearch() {
	const plan = planSearchNavigation(router.currentRoute.value.name?.toString(), keyword.value);
	if (!plan) {
		return;
	}
	if (plan.kind === 'index') {
		await router.replace({ name: WebRoute.INDEX });
		return;
	}
	const location = { name: WebRoute.SEARCH, params: { keyword: plan.keyword } } as const;
	await (plan.replace ? router.replace(location) : router.push(location));
}

const debounceSearch = debounce(toSearch, 300);

async function handleSearch() {
	debounceSearch();
}

function input() {
	if (status.composing) {
		return;
	}
	handleSearch();
}
</script>

<style scoped lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;
@use '@/scss/mixin/device.scss' as device;

.search-wrapper {
	// 桌面只是个定位壳：宽度由输入框自己的 450px 决定，不参与弹性分配
	display: block;
	flex: 0 1 auto;
	min-width: 0;
}

/**
 * 顶栏搜索框。
 *
 * 它属于顶栏，不是浮在顶栏上的一块板：底色只比顶栏**压暗一档**（`rgba(#000, .16)`），
 * 靠一条细描边和左侧放大镜说明「这里能搜」，不加顶部高光、不加投影。
 * 聚焦也只是把同一条描边提亮 + 一圈极淡的光晕。
 *
 * 试过两种更「有设计感」的做法，都因为突兀被否：
 * - 深色玻璃（`rgba(#000, .34)` + 顶部高光 + 大投影）：在亮色顶栏上是一块黑洞；
 * - 浅色玻璃（`rgba(#fff, .09)`）：紫色主题下偏亮还行，橙色主题下糊成一片雾。
 * 压暗一档在五套主题下都干净，也不会抢顶栏本身的渐变。
 */
.search {
	// 高度与圆角同源：`--el-component-size` 既是控件高度，也被下面拿去当圆角，
	// 所以改一处就得到一个等高圆头的胶囊。桌面设 40px → 实际 38px 高（Element 会从高度里扣掉
	// 上下各 1px 的描边空间），比顶栏其它 32px 的控件高一档，
	// 让它成为顶栏里唯一「值得点进去」的东西），手机仍走 34px。
	--el-component-size: 40px;
	--el-input-border-radius: var(--el-component-size);
	--el-input-placeholder-color: rgba(255, 255, 255, 0.56);
	--el-input-icon-color: rgba(255, 255, 255, 0.6);
	width: 450px;

	:deep(.el-input__wrapper) {
		padding: 0 18px;
		background-color: rgba(0, 0, 0, 0.16);
		box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.16) inset;
		transition:
			background-color 0.2s ease,
			box-shadow 0.2s ease;
	}

	:deep(.el-input__wrapper:hover) {
		background-color: rgba(0, 0, 0, 0.24);
		box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.28) inset;
	}

	:deep(.el-input__wrapper.is-focus) {
		background-color: rgba(0, 0, 0, 0.3);
		// 光晕用白色而不是主色：顶栏底色本身就是主色系，主色圈压上去看不见
		box-shadow:
			0 0 0 1px rgba(255, 255, 255, 0.55) inset,
			0 0 0 3px rgba(255, 255, 255, 0.1);
	}

	// 放大镜跟着描边一起亮，间距比默认略紧一点（图标本身自带内边距）
	:deep(.el-input__prefix) {
		margin-right: 6px;
		font-size: 15px;
		transition: color 0.2s ease;
	}

	:deep(.el-input__wrapper.is-focus .el-input__prefix) {
		color: #fff;
	}

	// 清空按钮：默认与图标同色，悬停纯白
	:deep(.el-input__clear) {
		color: rgba(255, 255, 255, 0.6);
		transition: color 0.18s ease;

		&:hover {
			color: #fff;
		}
	}
}

// 窄屏：输入框撑满中间剩下的空间，两侧按钮才留得住位置
@include device.mobile {
	.search-wrapper {
		// 必须是 basis 0：留 auto 会先按 450px 的内容宽占位，搜索框把左右两组顶出屏幕
		flex: 1 1 0;
	}

	.search {
		width: 100%;
		max-width: 100%;
		// 与刷新按钮同高（34px），一起塞进 48px 的窄屏顶栏；再高就把顶栏撑回桌面尺寸了。
		// 圆角不用另设，桌面那条 `--el-input-border-radius: var(--el-component-size)` 会跟着变
		--el-component-size: 34px;

		:deep(.el-input__wrapper) {
			padding: 0 12px;
		}

		// 手机上聚焦会唤起键盘，外圈光晕跟着键盘闪一下；只留描边
		:deep(.el-input__wrapper.is-focus) {
			box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.55) inset;
		}
	}
}
</style>
