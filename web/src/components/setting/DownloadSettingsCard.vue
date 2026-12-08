<template>
	<SettingSection
		title="下载源"
		hint="「新增视频」里从蜜柑搜索资源时用这里的域名与代理；它只影响搜索与磁力解析，与 Bangumi、AI 的出网配置互不干扰。"
		state-label="可用"
		:state-ok="true"
		:meta="meta"
		:loading="props.loading"
	>
		<SettingField label="蜜柑地址" hint="只接受蜜柑的两个域名；换镜像不影响解析，留空恢复默认">
			<div class="field-row">
				<el-input v-model="form.baseUrl" class="el-input--panel" placeholder="https://mikanime.tv" clearable />
				<el-button :disabled="props.loading" @click="restoreDefault">恢复默认</el-button>
			</div>
		</SettingField>

		<SettingAdvanced summary="代理 · 超时 · 并发">
			<SettingField label="代理" hint="留空直连；只作用于蜜柑，不继承 Bangumi 的代理">
				<el-input v-model="form.proxy" class="el-input--panel" placeholder="http://127.0.0.1:7890" clearable />
			</SettingField>
			<SettingField label="超时" hint="单次请求上限，1000 – 300000 毫秒">
				<el-input-number
					v-model="form.timeout"
					class="el-input-number--panel"
					:min="TIMEOUT_MIN"
					:max="TIMEOUT_MAX"
					:step="1000"
					controls-position="right"
					align="left"
				/>
				<span class="unit">毫秒</span>
			</SettingField>
			<SettingField label="并发数" hint="同时拉取的搜索请求数，1 – 16">
				<el-input-number
					v-model="form.concurrency"
					class="el-input-number--panel"
					:min="CONCURRENCY_MIN"
					:max="CONCURRENCY_MAX"
					:step="1"
					controls-position="right"
					align="left"
				/>
				<span class="unit">个</span>
			</SettingField>
		</SettingAdvanced>

		<template #footer>
			<el-button type="primary" :loading="status.saving" :disabled="props.loading" @click="save">
				保存
			</el-button>
			<el-button :loading="status.probing" :disabled="props.loading" @click="testConnection">
				测试连接
			</el-button>
			<span v-if="probeState" class="result" :class="{ failed: !probeState.ok }">
				<i class="dot"></i>
				{{ probeState.text }}
			</span>
		</template>
	</SettingSection>
</template>

<script setup lang="ts">
import type { SettingsView } from '@/api/settings';
import { probeDownloadSettings } from '@/api/settings';
import { useSettingsStore } from '@/stores/settings';
import { buildDownloadPatch, downloadFormFrom, type DownloadFormValues } from '@/utils/settings';
import { DEFAULT_MIKAN_BASE_URL } from '~shared/download-defaults';
import { CONCURRENCY_MAX, CONCURRENCY_MIN, TIMEOUT_MAX, TIMEOUT_MIN } from '~shared/settings-limits';
import SettingAdvanced from './SettingAdvanced.vue';
import SettingField from './SettingField.vue';
import SettingSection from './SettingSection.vue';
import { useProbe } from './useProbe';

const props = defineProps<{
	view: SettingsView | null;
	loading?: boolean;
}>();

const settingsStore = useSettingsStore();
const form = reactive<DownloadFormValues>(downloadFormFrom(null));
const status = useVueStatusRef('saving', 'probing');
const { state: probeState, probe, reset: resetProbe } = useProbe(probeDownloadSettings);

/** 头部摘要取已保存值，与表单里正在编辑的内容分开 */
const meta = computed(() => [
	{ label: '地址', value: props.view?.download.mikan.baseUrl || DEFAULT_MIKAN_BASE_URL },
	{
		label: '代理',
		value: props.view?.download.mikan.proxy || '直连',
	},
	{
		label: '超时',
		value: props.view?.download.mikan.timeout ? `${props.view.download.mikan.timeout} ms` : '—',
	},
	{ label: '并发', value: props.view ? `${props.view.download.mikan.concurrency} 路` : '—' },
]);

/** 只在首次拿到设置时回填，避免保存其它分组后覆盖本组未保存的编辑 */
let initialized = false;
watch(
	() => settingsStore.view,
	(view) => {
		if (view && !initialized) {
			Object.assign(form, downloadFormFrom(view));
			initialized = true;
		}
	},
	{ immediate: true },
);

/** 「恢复默认」只改表单，仍需点保存；直接提交会让用户来不及看默认值是什么 */
function restoreDefault() {
	form.baseUrl = DEFAULT_MIKAN_BASE_URL;
	resetProbe();
}

async function save() {
	if (status.saving) {
		return;
	}
	const patch = buildDownloadPatch(settingsStore.view, form);
	if (!Object.keys(patch).length) {
		ElMessage.info('下载源设置没有改动');
		return;
	}
	status.onSaving();
	try {
		const view = await settingsStore.save({ download: { mikan: patch } });
		Object.assign(form, downloadFormFrom(view));
		resetProbe();
		ElMessage.success('已保存');
	} finally {
		status.offSaving();
	}
}

/** 探测的是已保存的配置：页面上的未保存改动不参与 */
async function testConnection() {
	if (status.probing) {
		return;
	}
	status.onProbing();
	try {
		await probe();
	} finally {
		status.offProbing();
	}
}
</script>

<style scoped lang="scss">
@use '@/scss/token.scss' as token;
@use '@/scss/mixin/text.scss' as text;
@use 'sass:map';

.field-row {
	display: flex;
	align-items: center;
	gap: 10px;
	width: 100%;
}

.unit {
	flex: 0 0 auto;

	@include text.text(0.75rem, 1.5, map.get(token.$theme, 'l-6'));
}

.result {
	display: inline-flex;
	align-items: center;
	gap: 6px;
	margin-left: 4px;

	@include text.text(0.8125rem, 1.5, #8fd67a);

	.dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background-color: currentColor;
	}

	&.failed {
		color: var(--el-color-danger);
	}
}
</style>
