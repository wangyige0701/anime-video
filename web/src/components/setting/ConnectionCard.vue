<template>
	<SettingSection
		title="连接与重载"
		hint="仅在安卓客户端内可用。切换服务端会回到配对页；重新加载会按当前服务端地址重新打开页面。"
		:meta="meta"
	>
		<SettingField label="当前服务端" wide>
			<div class="connection-actions">
				<p class="summary">{{ summary }}</p>
				<div class="buttons">
					<el-button :disabled="status.opening" @click="openConnect">切换服务端 / 重新配对</el-button>
					<el-button type="primary" :disabled="status.opening" @click="reloadPage">重新加载页面</el-button>
				</div>
			</div>
		</SettingField>
	</SettingSection>
</template>

<script setup lang="ts">
import { ElMessage } from 'element-plus';
import SettingSection from '@/components/setting/SettingSection.vue';
import SettingField from '@/components/setting/SettingField.vue';
import { callNative, getNativeBridge } from '@/native/bridge';

/**
 * 原生壳的「连接与重载」入口。
 *
 * 两个需求都在这里收口：
 * 1. 同时开着正式服务与开发服务时，App 可能连到非预期的那个端口，而页面上原本没有
 *    任何切回连接页的入口，只能退出应用再关服务；现在直接打开原生连接页重选。
 * 2. 页面某个请求/资源失败后手机没有浏览器刷新按钮，这里提供一个始终可达的整页重载。
 */
const status = useVueStatusRef('opening');
const host = ref('');
const webPort = ref<number | null>(null);
const apiPort = ref<number | null>(null);
const secure = ref(true);

const inShell = computed(() => !!getNativeBridge());

const summary = computed(() => {
	if (!inShell.value) {
		return '当前不在安卓客户端内，请用手机上的 App 操作。';
	}
	if (!host.value) {
		return '还没有读取到已保存的服务端地址。';
	}
	return `${host.value} · Web ${webPort.value} · 接口 ${apiPort.value}${secure.value ? '' : ' · 明文（debug）'}`;
});

const meta = computed(() => [
	{ label: '运行环境', value: inShell.value ? '安卓客户端' : '浏览器' },
	{ label: '服务端', value: host.value || '未读取' },
]);

function loadServerInfo() {
	const result = callNative((bridge) => bridge.serverInfo?.() ?? '') as {
		ok: boolean;
		host?: string;
		webPort?: number;
		apiPort?: number;
		secure?: boolean;
	} | null;
	if (!result?.ok) {
		return;
	}
	host.value = result.host ?? '';
	webPort.value = typeof result.webPort === 'number' ? result.webPort : null;
	apiPort.value = typeof result.apiPort === 'number' ? result.apiPort : null;
	secure.value = result.secure !== false;
}

function openConnect() {
	if (status.opening) {
		return;
	}
	status.onOpening();
	try {
		const result = callNative((bridge) => bridge.openConnect?.() ?? '');
		if (!result?.ok) {
			ElMessage.warning(result?.message || '当前不在安卓客户端内，无法切换服务端');
			status.offOpening();
		}
		// 成功时壳会立刻切走界面，保持 disabled 防止重复点击
	} catch {
		status.offOpening();
	}
}

function reloadPage() {
	window.location.reload();
}

onMounted(loadServerInfo);
</script>

<style scoped lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;

.connection-actions {
	display: flex;
	flex-direction: column;
	gap: 12px;
	width: 100%;
}

.summary {
	margin: 0;
	color: map.get(token.$theme, 'l-8');
	font-size: 0.875rem;
	line-height: 1.6;
	word-break: break-all;
}

.buttons {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
}
</style>
