<template>
	<div class="load-failure" role="alert">
		<div class="card">
			<h2>{{ props.title }}</h2>
			<p class="message">{{ props.message }}</p>
			<el-button type="primary" size="large" :loading="props.retrying" @click="emit('retry')">
				{{ props.retryText }}
			</el-button>
		</div>
	</div>
</template>

<script setup lang="ts">
/**
 * 全局加载失败层。
 *
 * 移动端没有浏览器刷新按钮：首屏数据请求失败或路由分包下载失败后，只弹一条 toast
 * 会把用户留在空列表/旧页面上，除了重启应用没有恢复手段。这里用同一层覆盖整屏，
 * 给出明确原因与「重新加载」入口；重试成功即卸载。
 */
const props = withDefaults(
	defineProps<{
		title: string;
		message: string;
		retryText?: string;
		retrying?: boolean;
	}>(),
	{
		retryText: '重新加载',
		retrying: false,
	},
);

const emit = defineEmits<{
	retry: [];
}>();
</script>

<style scoped lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;

.load-failure {
	position: fixed;
	inset: 0;
	z-index: 1900;
	display: grid;
	place-items: center;
	padding: 24px;
	// 必须避开全局 loading 的 z-index 2000：重试期间由它显示进度
	background-color: map.get(token.$theme, 'd-1');
}

.card {
	display: flex;
	flex-direction: column;
	align-items: flex-start;
	gap: 12px;
	width: 100%;
	max-width: 380px;
	padding: 24px 22px;
	border: 1px solid rgba(255, 255, 255, 0.1);
	border-radius: token.$radius-ex-lg;
	background-color: rgba(0, 0, 0, 0.28);
	box-shadow: 0 18px 44px rgba(0, 0, 0, 0.4);
}

h2 {
	margin: 0;
	color: map.get(token.$theme, 'l-9');
	font-size: 1.05rem;
	font-weight: 600;
	line-height: 1.5;
}

.message {
	margin: 0 0 4px;
	color: map.get(token.$theme, 'l-7');
	font-size: 0.8125rem;
	line-height: 1.7;
	word-break: break-word;
}
</style>
