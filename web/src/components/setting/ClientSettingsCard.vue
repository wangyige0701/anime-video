<template>
	<SettingSection
		title="安卓客户端"
		hint="手机与这台电脑在同一局域网时，用手机浏览器打开下载页安装；首次使用需要输入下面的配对码。"
		:state-label="statusText"
		:state-ok="pairingRequired"
		:meta="meta"
		:loading="loading"
	>
		<SettingField
			label="配对码"
			hint="5 分钟内有效，用一次即失效。这是只读码；要从另一台电脑管理片库，用 CLI 的 pair code --admin 生成管理码"
		>
			<div class="pair-code">
				<span class="code" :class="{ expired: !activeCode }">{{ codeText }}</span>
				<span class="countdown">{{ countdownText }}</span>
			</div>
			<el-button :loading="refreshing" @click="reloadCode">{{ generateText }}</el-button>
		</SettingField>

		<SettingField label="已配对设备" hint="清除后所有手机都需要重新配对">
			<span class="token-count">{{ tokenCountText }}</span>
			<el-button :disabled="!tokenCount || resetting" :loading="resetting" @click="resetAll"> 清除 </el-button>
		</SettingField>

		<template #footer>
			<!-- 下载页与设置页同源，用相对路径即可，换端口也不用改 -->
			<a class="download-link" href="/download/" target="_blank" rel="noreferrer">打开下载页</a>
		</template>
	</SettingSection>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import SettingSection from '@/components/setting/SettingSection.vue';
import SettingField from '@/components/setting/SettingField.vue';
import { getPairingCode, getPairingStatus, regeneratePairingCode, resetPairing } from '@/api/pairing';
import { formatDuration } from '@/utils/duration';

/**
 * 安卓客户端设置。
 *
 * 面板与网页都只是「看配对码」的窗口，真正的配对发生在手机上（提交配对码换 token）。
 * 倒计时按服务端返回的过期时间算，不按本地时长递减——两者不一致时以服务端为准。
 */
const loading = ref(false);
const refreshing = ref(false);
const resetting = ref(false);
const code = ref('');
const expiresAt = ref(0);
const tokenCount = ref(0);
const adminTokenCount = ref(0);
const pairingRequired = ref(true);
const now = ref(Date.now());

let timer: number | null = null;

const remainingSeconds = computed(() => Math.max(0, Math.ceil((expiresAt.value - now.value) / 1000)));
/**
 * 只在有效期内算「有码」。
 *
 * 过期后必须回到默认状态：6 位数字留在页面上，用户会以为还能拿去配对，
 * 而服务端那个码早就作废了。清空后由用户点按钮显式生成下一个。
 */
const activeCode = computed(() => (code.value && expiresAt.value > now.value ? code.value : ''));
const codeText = computed(() => activeCode.value || '------');
const countdownText = computed(() => (activeCode.value ? `剩余 ${formatDuration(remainingSeconds.value)}` : '未生成'));
/** 没有可用码时按钮语义是「生成」，不是替换一个还在显示的东西 */
const generateText = computed(() => (activeCode.value ? '重新生成' : '生成配对码'));

/** 只读设备与可管理设备分开数：排查「谁能改数据」时这个数比总数有用 */
const tokenCountText = computed(() => {
	if (tokenCount.value <= 0) {
		return '暂无';
	}
	return adminTokenCount.value > 0
		? `${tokenCount.value} 台（管理 ${adminTokenCount.value}）`
		: `${tokenCount.value} 台`;
});
const statusText = computed(() => (pairingRequired.value ? '配对已开启' : '配对已关闭'));
const meta = computed(() => [
	{ label: '已配对', value: tokenCountText.value },
	{ label: '发现服务', value: 'UDP 47825' },
]);

async function loadCode() {
	refreshing.value = true;
	try {
		const view = await getPairingCode();
		// 服务端在有效期内会返回原来那个码；已经过期的一律不显示
		code.value = view.expiresAt > Date.now() ? view.code : '';
		expiresAt.value = code.value ? view.expiresAt : 0;
		now.value = Date.now();
	} catch {
		// 非本机访问会被服务端拒绝，这里只显示不可用，不额外弹提示
		code.value = '';
		expiresAt.value = 0;
	} finally {
		refreshing.value = false;
	}
}

async function loadStatus() {
	loading.value = true;
	try {
		const view = await getPairingStatus();
		pairingRequired.value = view.required;
		tokenCount.value = view.tokenCount ?? 0;
		adminTokenCount.value = view.adminTokenCount ?? 0;
	} catch {
		pairingRequired.value = true;
		tokenCount.value = 0;
		adminTokenCount.value = 0;
	} finally {
		loading.value = false;
	}
}

async function reloadCode() {
	refreshing.value = true;
	try {
		// 必须走「强制换新」的接口：GET 在有效期内返回的还是原来那个码
		const view = await regeneratePairingCode();
		code.value = view.code;
		expiresAt.value = view.expiresAt;
		now.value = Date.now();
		ElMessage.success('已生成新的配对码');
	} catch {
		ElMessage.error('生成失败，请确认是在运行服务的这台电脑上操作');
	} finally {
		refreshing.value = false;
	}
}

async function resetAll() {
	resetting.value = true;
	try {
		const { revoked } = await resetPairing();
		tokenCount.value = 0;
		ElMessage.success(revoked > 0 ? `已清除 ${revoked} 台设备` : '没有已配对的设备');
	} finally {
		resetting.value = false;
	}
}

onMounted(() => {
	timer = window.setInterval(() => {
		now.value = Date.now();
		// 到期即抹掉数字：旧码在服务端已作废，留着只会让人拿去配对再失败
		if (code.value && now.value >= expiresAt.value) {
			code.value = '';
			expiresAt.value = 0;
		}
	}, 1000);
	void loadStatus();
	void loadCode();
});

onBeforeUnmount(() => {
	if (timer !== null) {
		window.clearInterval(timer);
		timer = null;
	}
});
</script>

<style scoped lang="scss">
@use '@/scss/token.scss' as token;
@use 'sass:map';

.pair-code {
	display: flex;
	align-items: baseline;
	gap: 12px;
}

.code {
	font-family: 'JetBrains Mono', 'Cascadia Mono', Consolas, monospace;
	font-size: 22px;
	letter-spacing: 4px;
	color: map.get(token.$theme, 'l-9');

	&.expired {
		color: map.get(token.$theme, 'l-6');
	}
}

.countdown {
	font-size: 12px;
	color: map.get(token.$theme, 'l-6');
}

.token-count {
	font-size: 13px;
	color: map.get(token.$theme, 'l-9');
}

.download-link {
	display: inline-flex;
	align-items: center;
	height: 32px;
	padding: 0 16px;
	border-radius: 6px;
	background: map.get(token.$theme, 'primary');
	color: #fff;
	font-size: 13px;
	text-decoration: none;

	&:hover {
		filter: brightness(1.08);
	}
}
</style>
