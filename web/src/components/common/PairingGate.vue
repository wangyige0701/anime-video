<template>
	<div class="pairing-gate">
		<div class="card">
			<p class="badge">未配对</p>
			<h1>这台设备还没有配对</h1>
			<p class="lead">输入运行服务的那台电脑上显示的 6 位配对码，即可开始使用。</p>

			<div class="code-row">
				<el-input
					:model-value="code"
					class="code-input"
					size="large"
					:maxlength="PAIRING_CODE_LENGTH"
					inputmode="numeric"
					autocomplete="one-time-code"
					placeholder="6 位数字"
					:disabled="status.submitting"
					@input="onInput"
					@keyup.enter="submit"
				/>
				<el-button type="primary" size="large" :loading="status.submitting" @click="submit">配对</el-button>
			</div>
			<p v-if="error" class="error">{{ error }}</p>

			<div class="divider"><span>或者</span></div>

			<a class="download" href="/download" target="_blank" rel="noreferrer">
				<el-icon :size="16"><Download /></el-icon>
				下载安卓客户端
			</a>
			<p class="hint">
				配对码在电脑上的「设置 → 客户端」里，5 分钟内有效。<br />
				想修改片库，就用同一处生成的<b>管理码</b>配对。
			</p>
		</div>
	</div>
</template>

<script setup lang="ts">
import { Download } from '@element-plus/icons-vue';
import { PAIRING_CODE_LENGTH } from '~shared/pairing';
import { pairDevice } from '@/api/pairing';
import { callNative } from '@/native/bridge';
import { getApiErrorMessage } from '@/utils/apiError';

/**
 * 未配对设备的入口页。
 *
 * 原先未配对时页面照常渲染，首屏几个请求全部 401，用户看到的是空白页加一串
 * 「本设备尚未配对」；而下载安装包的入口藏在只有电脑才显示的「设置 → 客户端」里，
 * 手机用户因此卡在「不配对不能下载、不下载又配对不了」的死循环。
 *
 * 这里把两件事并排给出：直接输配对码（服务端种同站 cookie，手机浏览器也能用），
 * 或者先下载安卓客户端。配对码只能在电脑上看——它是「人在机器前」的证明，不在这里展示。
 */
const code = ref('');
const status = useVueStatusRef('submitting');
const error = ref('');

/** 只留数字：输入法可能带空格或全角字符，交给服务端校验前先收干净 */
function onInput(value: string) {
	code.value = value.replace(/\D/g, '').slice(0, PAIRING_CODE_LENGTH);
	error.value = '';
}

async function submit() {
	if (status.submitting || code.value.length !== PAIRING_CODE_LENGTH) {
		return;
	}
	status.onSubmitting();
	error.value = '';
	try {
		const result = await pairDevice(code.value);
		// 安卓壳里必须把新 token 同步回原生存储：否则下次启动壳会拿旧 token 覆盖
		// WebView 刚种下的 cookie，又会回到这个配对页，表现成「每次进入都要输配对码」。
		if (result?.token) {
			callNative((bridge) => bridge.updateToken?.(result.token) ?? '');
		}
		// 配对成功后服务端已种下 cookie：整页重载才能把首屏数据与权限一起拉回来
		location.reload();
	} catch (cause) {
		// 服务端的失败原因是 text/plain（「配对码不正确或已过期」），
		// 直接用 `message` 只会拿到 axios 的英文原文
		error.value = getApiErrorMessage(cause) || '配对失败，请重试';
		code.value = '';
		status.offSubmitting();
	}
}
</script>

<style scoped lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;

.pairing-gate {
	position: fixed;
	inset: 0;
	z-index: 1200;
	display: grid;
	place-items: center;
	padding: 24px;
	overflow: auto;
	background: var(--theme-bg);
	background-attachment: fixed;
}

.card {
	width: 100%;
	max-width: 380px;
	padding: 28px 24px 24px;
	border: 1px solid map.get(token.$theme, 'l-4');
	border-radius: token.$radius-ex-lg;
	background-color: rgb(0 0 0 / 35%);
	box-shadow: 0 20px 48px rgb(0 0 0 / 45%);
	backdrop-filter: blur(12px);
}

.badge {
	display: inline-block;
	margin: 0 0 14px;
	padding: 2px 8px;
	border-radius: token.$radius-ex-sm;
	background-color: map.get(token.$theme, 'l-4');
	color: map.get(token.$theme, 'l-9');
	font-size: 12px;
	line-height: 1.6;
}

h1 {
	margin: 0 0 8px;
	color: map.get(token.$theme, 'l-9');
	font-size: 20px;
	font-weight: 600;
}

.lead {
	margin: 0 0 20px;
	color: map.get(token.$theme, 'l-7');
	font-size: 13px;
	line-height: 1.7;
}

.code-row {
	display: flex;
	gap: 8px;
}

.code-input {
	flex: 1;

	// 手机上字号小于 16px 会触发 iOS 自动放大，配对码又需要看清
	:deep(input) {
		font-size: 18px;
		letter-spacing: 6px;
		text-align: center;
	}

	// 占位文字不要跟着拉开：六个中文字被拆成「6 位 数 字」反而更像已经填了内容
	:deep(input::placeholder) {
		letter-spacing: 0;
	}
}

.error {
	margin: 10px 0 0;
	color: #ff8f8f;
	font-size: 12px;
	line-height: 1.6;
}

.divider {
	display: flex;
	align-items: center;
	gap: 10px;
	margin: 20px 0 16px;
	color: map.get(token.$theme, 'l-6');
	font-size: 12px;

	&::before,
	&::after {
		flex: 1;
		height: 1px;
		background-color: map.get(token.$theme, 'l-3');
		content: '';
	}
}

.download {
	display: flex;
	align-items: center;
	justify-content: center;
	gap: 6px;
	width: 100%;
	padding: 11px 16px;
	border: 1px solid map.get(token.$theme, 'l-4');
	border-radius: token.$radius-base;
	color: map.get(token.$theme, 'l-9');
	font-size: 14px;
	text-decoration: none;

	&:hover {
		border-color: map.get(token.$theme, 'l-6');
		background-color: rgb(255 255 255 / 4%);
	}
}

.hint {
	margin: 14px 0 0;
	color: map.get(token.$theme, 'l-6');
	font-size: 12px;
	line-height: 1.7;
}
</style>
