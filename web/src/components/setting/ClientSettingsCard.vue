<template>
	<SettingSection
		title="安卓客户端"
		hint="手机与这台电脑在同一局域网时，用手机浏览器打开下载页安装；首次使用需要输入下面的配对码。"
		:state-label="statusText"
		:state-ok="status.pairingRequired"
		:meta="meta"
		:loading="status.loading"
	>
		<SettingField
			label="配对码"
			hint="5 分钟内有效，用一次即失效。这是只读码；要从另一台电脑管理片库，用 CLI 的 pair code --admin 生成管理码"
		>
			<div class="pair-code">
				<span class="code" :class="{ expired: !activeCode }">{{ codeText }}</span>
				<span class="countdown">{{ countdownText }}</span>
			</div>
			<el-button :loading="status.refreshing" @click="reloadCode">{{ generateText }}</el-button>
		</SettingField>

		<SettingField label="已配对设备" align="top" wide>
			<div class="device-panel">
				<!-- 说明与「全部清除」同一行：文字占满剩余宽度、长了就换行，按钮钉在右端 -->
				<div class="device-toolbar">
					<p class="device-hint">撤销一台设备后它需要重新配对；配对时间与来源地址由服务端记录，仅本机可见</p>
					<!-- 判据同时看计数：列表请求失败（devices 为空）但服务端确实有 token 时，
					     只按列表长度置灰会让「全部清除」变成点不动的按钮 -->
					<el-button
						size="small"
						:disabled="(!devices.length && !tokenCount) || status.resetting"
						:loading="status.resetting"
						@click="resetAll"
					>
						全部清除
					</el-button>
				</div>

				<p v-if="status.devicesLoading" class="device-empty">读取中…</p>
				<!-- 列表接口在「配对已关闭」时会被服务端拒掉（/pair/* 一并 403），
				     而状态接口仍能报出设备数：两者相矛盾时要说明原因，不能假装没有设备 -->
				<p v-else-if="!devices.length && tokenCount" class="device-empty">
					暂时读不到设备列表（配对已关闭或请求失败）
				</p>
				<!-- 真正的空态：配个设备图标，且颜色比另两条（读取中 / 读不到）再弱一档——
				     否则「暂无已配对设备」在深色底上和正常正文看不出区别 -->
				<div v-else-if="!devices.length" class="device-empty is-none">
					<el-icon class="device-empty-icon"><Cellphone /></el-icon>
					<span>暂无已配对设备</span>
				</div>
				<ul v-else class="device-items">
					<li v-for="device in devices" :key="device.id" class="device-item">
						<div class="device-head">
							<span class="device-name">{{ deviceTitle(device) }}</span>
							<span v-if="device.scope === 'admin'" class="device-scope">管理</span>
							<span class="device-time">配对于 {{ formatMoment(device.createdAt) }}</span>
						</div>
						<div class="device-foot">
							<span class="device-meta">{{ deviceMeta(device) }}</span>
							<button
								type="button"
								class="device-remove"
								:disabled="!!revokingId"
								@click="removeDevice(device)"
							>
								{{ revokingId === device.id ? '撤销中…' : '撤销' }}
							</button>
						</div>
					</li>
				</ul>
			</div>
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
import { Cellphone } from '@element-plus/icons-vue';
import SettingSection from '@/components/setting/SettingSection.vue';
import SettingField from '@/components/setting/SettingField.vue';
import {
	getPairedDevices,
	getPairingCode,
	getPairingStatus,
	regeneratePairingCode,
	resetPairing,
	revokePairedDevice,
	type PairedDeviceView,
} from '@/api/pairing';
import { confirmDialog } from '@/utils/dialog/confirm';
import { formatDuration } from '@/utils/duration';
import { formatMoment } from '@/utils/format';

/**
 * 安卓客户端设置。
 *
 * 面板与网页都只是「看配对码」的窗口，真正的配对发生在手机上（提交配对码换 token）。
 * 倒计时按服务端返回的过期时间算，不按本地时长递减——两者不一致时以服务端为准。
 */
const status = useVueStatusRef('loading', 'refreshing', 'resetting', 'devicesLoading', [
	'pairingRequired',
	true,
] as const);
const revokingId = ref('');
const devices = ref<PairedDeviceView[]>([]);
const code = ref('');
const expiresAt = ref(0);
const tokenCount = ref(0);
const adminTokenCount = ref(0);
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
const statusText = computed(() => (status.pairingRequired ? '配对已开启' : '配对已关闭'));
const meta = computed(() => [
	{ label: '已配对', value: tokenCountText.value },
	{ label: '发现服务', value: 'UDP 47825' },
]);

/** 升级前配对的设备没有机型可报，只有 token；给它一个明确的称呼，别显示空白 */
function deviceTitle(device: PairedDeviceView) {
	return device.name || '未知设备';
}

/**
 * 一行说清「什么系统、从哪来、最近何时活跃」。
 *
 * IP 优先用 `lastIp`：手机上 DHCP 续租很常见，首次地址早已失效，`createdIp` 只在
 * 一个都没记录时兜底。最近活跃与配对时间相差不到一分钟就不重复显示。
 */
function deviceMeta(device: PairedDeviceView) {
	const parts = [device.platform, device.lastIp || device.createdIp].filter((part) => !!part);
	if (device.lastSeenAt - device.createdAt > 60_000) {
		parts.push(`最近 ${formatMoment(device.lastSeenAt)}`);
	}
	return parts.length ? parts.join(' · ') : '未记录设备信息';
}

async function loadDevices() {
	status.onDevicesLoading();
	try {
		const { devices: list } = await getPairedDevices();
		devices.value = list;
	} catch {
		// 非本机访问会被服务端拒绝：列表留空即可，配对码那一栏已经表达了同样的限制
		devices.value = [];
	} finally {
		status.offDevicesLoading();
	}
}

/**
 * 撤销单台设备。
 *
 * 二次确认是必要的：撤销后手机立刻变成未配对，而重新配对要人跑到电脑前看码——
 * 误点一次的代价比一次确认大得多。走项目的 `openDialog()`（`confirmDialog()`），
 * 不用 `ElMessageBox`：那套不读主题变量，深色下会变成一块白底方块。
 */
async function removeDevice(device: PairedDeviceView) {
	const confirmed = await confirmDialog({
		title: '撤销配对',
		message: `撤销「${deviceTitle(device)}」的配对？之后这台设备要重新输入配对码才能使用。`,
		confirmText: '撤销',
		danger: true,
	});
	if (!confirmed) {
		return;
	}
	revokingId.value = device.id;
	try {
		await revokePairedDevice(device.id);
		devices.value = devices.value.filter((item) => item.id !== device.id);
		// 计数按列表重算，避免再发一次 status 请求；管理数取决于被删那台的权限
		tokenCount.value = devices.value.length;
		adminTokenCount.value = devices.value.filter((item) => item.scope === 'admin').length;
		ElMessage.success('已撤销该设备的配对');
	} catch (caught) {
		ElMessage.warning(caught instanceof Error ? caught.message : '撤销失败，请稍后重试');
		// 服务端可能已经被别处改过（例如 CLI 清了全部配对），重取一次以真实状态为准
		void loadDevices();
	} finally {
		revokingId.value = '';
	}
}

async function loadCode() {
	status.onRefreshing();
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
		status.offRefreshing();
	}
}

async function loadStatus() {
	status.onLoading();
	try {
		const view = await getPairingStatus();
		if (view.required) {
			status.onPairingRequired();
		} else {
			status.offPairingRequired();
		}
		tokenCount.value = view.tokenCount ?? 0;
		adminTokenCount.value = view.adminTokenCount ?? 0;
	} catch {
		status.onPairingRequired();
		tokenCount.value = 0;
		adminTokenCount.value = 0;
	} finally {
		status.offLoading();
	}
}

async function reloadCode() {
	status.onRefreshing();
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
		status.offRefreshing();
	}
}

/**
 * 清除全部配对。
 *
 * 同样要二次确认：所有手机与远端电脑一起掉线，而重新配对要逐台走到电脑前看码。
 * 数量以服务端已知的 `tokenCount` 为准（列表可能读不到），文案里说清会影响几台。
 */
async function resetAll() {
	const count = devices.value.length || tokenCount.value;
	const confirmed = await confirmDialog({
		title: '清除全部配对',
		message: `清除已配对的 ${count} 台设备？所有手机与电脑都会立刻断开，需要重新输入配对码才能使用。`,
		confirmText: '全部清除',
		danger: true,
	});
	if (!confirmed) {
		return;
	}
	status.onResetting();
	try {
		const { revoked } = await resetPairing();
		tokenCount.value = 0;
		adminTokenCount.value = 0;
		devices.value = [];
		ElMessage.success(revoked > 0 ? `已清除 ${revoked} 台设备` : '没有已配对的设备');
	} finally {
		status.offResetting();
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
	void loadDevices();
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

/**
 * 已配对设备列表。
 *
 * 每台两行：第一行「设备名 + 权限 + 配对时间」，第二行「系统 · 地址 · 最近活跃 + 撤销」。
 * 名称与地址都可能很长（机型名、IPv6），一律单行省略——这里要的是「一眼认出是哪台」，
 * 完整值放在 `title` 里，比多行换行把卡片撑高更好扫。
 */
.device-panel {
	display: flex;
	flex-direction: column;
	gap: 8px;
	width: 100%;
}

/**
 * 说明 + 「全部清除」的行内工具条。
 *
 * 两者必须在同一行（用户明确要求）：说明 `flex: 1` 占满剩余宽度、允许换行，
 * 按钮 `flex-shrink: 0` 钉在右端。`align-items: center` 让说明换到两行时按钮仍在
 * 垂直中线上，不会被顶到行首。
 */
.device-toolbar {
	display: flex;
	align-items: center;
	gap: 12px;
}

.device-hint {
	flex: 1;
	min-width: 0;
	margin: 0;
	font-size: 12px;
	line-height: 1.5;
	color: map.get(token.$theme, 'l-6');
}

.device-empty {
	display: flex;
	align-items: center;
	gap: 6px;
	margin: 0;
	font-size: 13px;
	color: map.get(token.$theme, 'l-6');
}

/**
 * 真正的空态弱化到 `l-4`：`l-6` 在深色卡片底上仍像正常正文，
 * 而这里只是「没有数据」的占位，不该和设备名抢注意力。
 */
.device-empty.is-none {
	padding: 4px 0;
	color: map.get(token.$theme, 'l-4');
}

.device-empty-icon {
	font-size: 22px;
	color: map.get(token.$theme, 'l-3');
}

.device-items {
	display: flex;
	flex-direction: column;
	gap: 6px;
	margin: 0;
	padding: 0;
	list-style: none;
}

.device-item {
	display: flex;
	flex-direction: column;
	gap: 4px;
	padding: 8px 10px;
	border: 1px solid rgba(#fff, 0.08);
	border-radius: 8px;
	background-color: rgba(#000, 0.18);
}

.device-head,
.device-foot {
	display: flex;
	align-items: center;
	gap: 8px;
	min-width: 0;
}

.device-name {
	font-size: 13px;
	font-weight: 500;
	color: map.get(token.$theme, 'l-9');
	overflow: hidden;
	white-space: nowrap;
	text-overflow: ellipsis;
}

.device-scope {
	flex-shrink: 0;
	padding: 0 5px;
	font-size: 11px;
	font-weight: 500;
	line-height: 17px;
	/* 底色用中性半透明白、文字用 Element 的警告色：主题有五种，写死紫色会有一半对不上 */
	color: var(--el-color-warning);
	background-color: rgba(#fff, 0.1);
	border-radius: 4px;
}

.device-time {
	flex-shrink: 0;
	margin-left: auto;
	font-size: 11px;
	color: map.get(token.$theme, 'l-6');
}

.device-meta {
	flex: 1;
	min-width: 0;
	font-size: 11px;
	color: map.get(token.$theme, 'l-6');
	overflow: hidden;
	white-space: nowrap;
	text-overflow: ellipsis;
}

.device-remove {
	flex-shrink: 0;
	padding: 0;
	font-size: 12px;
	color: var(--el-color-danger);
	background: none;
	border: 0;
	cursor: pointer;

	&:hover {
		filter: brightness(1.1);
	}

	&:disabled {
		opacity: 0.5;
		cursor: default;
	}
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
