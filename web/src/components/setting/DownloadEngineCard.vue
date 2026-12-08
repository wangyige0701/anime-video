<template>
	<SettingSection
		title="下载器"
		hint="可选。配好之后「从网络获取」会多一个「交给下载器」：服务端把磁力交给它，下完自动入库（下载器要与本服务在同一台机器上）。"
		:state-label="stateLabel"
		:state-ok="Boolean(props.view?.download.engine.configured)"
		:meta="meta"
		:loading="props.loading"
	>
		<SettingField label="类型" hint="关掉后「交给下载器」不再出现，已搜索到的资源仍可复制磁力">
			<el-select v-model="form.kind" class="el-select--panel" :disabled="props.loading">
				<el-option
					v-for="option in KIND_OPTIONS"
					:key="option.value"
					:label="option.label"
					:value="option.value"
				/>
			</el-select>
		</SettingField>

		<template v-if="form.kind !== 'none'">
			<SettingField label="地址" hint="不带路径的 http(s) 地址；下载器在本机或局域网都可以">
				<el-input
					v-model="form.url"
					class="el-input--panel"
					:placeholder="form.kind === 'aria2' ? 'http://127.0.0.1:6800' : 'http://127.0.0.1:8080'"
					clearable
				/>
			</SettingField>

			<SettingField
				v-if="form.kind === 'qbittorrent'"
				label="用户名"
				hint="qBittorrent「选项 → Web 界面」里的用户名"
			>
				<el-input v-model="form.username" class="el-input--panel" autocomplete="off" clearable />
			</SettingField>

			<SettingField :label="form.kind === 'aria2' ? 'RPC 密钥' : '密码'" :hint="passwordHint">
				<el-input
					v-model="form.password"
					class="el-input--panel"
					type="password"
					autocomplete="new-password"
					show-password
					:placeholder="passwordPlaceholder"
				/>
			</SettingField>
		</template>

		<template #footer>
			<el-button type="primary" :loading="status.saving" :disabled="props.loading" @click="save">
				保存
			</el-button>
			<el-button
				:loading="status.probing"
				:disabled="props.loading || form.kind === 'none'"
				@click="testConnection"
			>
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
import { probeDownloadEngineSettings } from '@/api/settings';
import { useSettingsStore } from '@/stores/settings';
import { buildEnginePatch, engineFormFrom, type EngineFormValues } from '@/utils/settings';
import type { DownloadEngineKind } from '~shared/download-defaults';
import SettingField from './SettingField.vue';
import SettingSection from './SettingSection.vue';
import { useProbe } from './useProbe';

const props = defineProps<{
	view: SettingsView | null;
	loading?: boolean;
}>();

const KIND_OPTIONS: Array<{ value: DownloadEngineKind; label: string }> = [
	{ value: 'none', label: '不用下载器' },
	{ value: 'qbittorrent', label: 'qBittorrent' },
	{ value: 'aria2', label: 'aria2' },
];

const settingsStore = useSettingsStore();
const form = reactive<EngineFormValues>(engineFormFrom(null));
const status = useVueStatusRef('saving', 'probing');
const { state: probeState, probe, reset: resetProbe } = useProbe(probeDownloadEngineSettings);

const stateLabel = computed(() => (props.view?.download.engine.configured ? '已启用' : '未启用'));

const passwordHint = computed(() =>
	form.kind === 'aria2'
		? 'aria2 没有用户名，只认 --rpc-secret；这一栏填那个密钥（没开鉴权就留空）'
		: '留空表示不修改；密码框不会回填已保存的值',
);

/** 有已保存的密码时把提示写进 placeholder：密码框空着不代表没有 */
const passwordPlaceholder = computed(() => {
	if (form.password) {
		return '';
	}
	return props.view?.download.engine.hasPassword
		? `已保存 ${props.view.download.engine.passwordMasked}，留空不改`
		: '没有设置密码';
});

const meta = computed(() => {
	const engine = props.view?.download.engine;
	if (!engine || engine.kind === 'none') {
		return [{ label: '状态', value: '不用下载器' }];
	}
	return [
		{ label: '类型', value: engine.kind === 'aria2' ? 'aria2' : 'qBittorrent' },
		{ label: '地址', value: engine.url || '未填写' },
	];
});

/** 只在首次拿到设置时回填，避免保存其它分组后覆盖本组未保存的编辑 */
let initialized = false;
watch(
	() => settingsStore.view,
	(view) => {
		if (view && !initialized) {
			Object.assign(form, engineFormFrom(view));
			initialized = true;
		}
	},
	{ immediate: true },
);

async function save() {
	if (status.saving) {
		return;
	}
	const patch = buildEnginePatch(settingsStore.view, form);
	// 关掉下载器时 url 也该跟着清掉：留着地址会让「未启用」和「配好了」在视图里看起来一样
	if (form.kind === 'none' && !patch.url) {
		patch.url = '';
	}
	if (!Object.keys(patch).length) {
		ElMessage.info('下载器设置没有改动');
		return;
	}
	status.onSaving();
	try {
		const view = await settingsStore.save({ download: { engine: patch } });
		Object.assign(form, engineFormFrom(view));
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
