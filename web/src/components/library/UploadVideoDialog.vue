<template>
	<div class="upload-dialog">
		<!-- 选文件：点击与拖拽都走同一个 input，避免两套状态 -->
		<div v-if="phase === 'pick'" class="pick">
			<label
				class="drop"
				:class="{ over: dragging }"
				@dragover.prevent="dragging = true"
				@dragleave="dragging = false"
				@drop.prevent="onDrop"
			>
				<input ref="inputRef" class="file" type="file" :accept="ACCEPT" @change="onChange" />
				<el-icon class="drop-icon"><UploadFilled /></el-icon>
				<span class="drop-title">点这里选视频，或直接拖进来</span>
				<span class="drop-hint">{{ ACCEPT_HINT }}</span>
			</label>

			<div v-if="file" class="picked">
				<div class="picked-head">
					<span class="picked-name" :title="file.name">{{ file.name }}</span>
					<span class="picked-size">{{ formatBytes(file.size) }}</span>
				</div>
				<el-input v-model="fileName" maxlength="200" placeholder="文件名（可改，扩展名要保留）" />
				<p v-if="isReplace" class="hint">
					替换「{{ replaceEpisodeTitle }}」的片源：旧文件会移到库的回收目录，播放进度与收藏跟着迁到新文件。
				</p>
				<p v-else-if="isSlot" class="hint">
					补到「{{ seasonTitle }}」的「{{ slotTitle }}」：文件名会按集号与官方标题生成（第 01 集 …），
					不沿用你选的文件名，这样才不会因为发布组的命名变成另一集。
				</p>
				<p v-else class="hint">保存到「{{ seasonTitle }}」。同名文件不会自动改名，会提示冲突让你先处理。</p>
				<p v-if="resumeBytes" class="hint resume">
					检测到上次传到 {{ formatBytes(resumeBytes) }}，点「继续上传」从断点接着传。
				</p>
			</div>
		</div>

		<div v-else class="progress-panel">
			<div class="progress-head">
				<p class="progress-title" :title="fileName">{{ fileName }}</p>
				<!-- 百分比跟字节数分两行：一行里塞「12.3 MB / 1.2 GB · 3.4 MB/s · 42%」会读不过来 -->
				<span class="progress-percent">{{ percent }}%</span>
			</div>
			<!--
				自绘轨道条，不用 el-progress。
				它的条身颜色来自 Element 自己的变量与内联样式，在对话框主题里改不动
				（试过 `:deep(.el-progress-bar__inner)`，实际观感仍是一根灰白细线）；
				这里只需要「一条有槽的进度」，自己画反而更好控。
			-->
			<div
				class="track"
				:class="{ 'is-done': phase === 'done', 'is-failed': phase === 'failed' }"
				role="progressbar"
				:aria-valuenow="percent"
				aria-valuemin="0"
				aria-valuemax="100"
			>
				<div class="fill" :style="{ width: percent + '%' }"></div>
			</div>
			<p class="progress-meta">{{ doneText }}</p>
		</div>

		<p v-if="error" class="error">{{ error }}</p>

		<div class="footer">
			<el-button v-if="phase === 'pick'" @click="props.dialog.cancel()">取消</el-button>
			<!-- 完成态没有「放弃」可言：那时会话已经结束，按钮的语义只剩「关闭」 -->
			<el-button v-if="phase !== 'done'" :disabled="busy" @click="abandon">放弃</el-button>
			<el-button v-if="phase === 'failed'" type="primary" :disabled="busy" @click="retry">重试</el-button>
			<el-button v-if="phase === 'pick'" type="primary" :disabled="!canStart" :loading="starting" @click="start">
				{{ resumeBytes ? '继续上传' : '开始上传' }}
			</el-button>
			<el-button v-else-if="phase === 'done'" type="primary" @click="finish">完成</el-button>
		</div>
	</div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import type { FinalizeVideoResult } from '@/@types/upload';
import type { DialogManager } from '@/utils/dialog';
import { UploadFilled } from '@element-plus/icons-vue';
import {
	completeVideoUpload,
	createUploadSession,
	deleteUploadSession,
	getUploadSession,
	putUploadChunk,
} from '@/api/upload';
import { getApiErrorMessage } from '@/utils/apiError';
import { sanitizeEntryName } from '@/utils/entryName';
import { forgetPending, findPending, rememberPending } from '@/utils/uploadSessions';

/**
 * 上传视频到当前季。
 *
 * 目标季由调用方给死（`seasonId`），对话框里不提供「换个目录」——上传是「往这一季补一集」，
 * 能选目录就变成了另一个功能，还要重新走一遍路径授权。
 *
 * 分片按服务端下发的 `chunkSize`（视频 8MiB）切，顺序发送、单片失败重试两次。
 * 进度按「已完成片数」算而不是 `onUploadProgress`：一片一两秒，按片更新已经够平滑，
 * 而 `onUploadProgress` 在不同浏览器对 Blob 的支持并不一致。
 *
 * 关闭对话框不等于放弃：会话留在服务端 30 分钟，`utils/uploadSessions.ts` 记住
 * `uploadId`，再次打开选同一个文件（同名同大小）能看到「继续上传」。
 */

const props = defineProps<{
	dialog: DialogManager<FinalizeVideoResult>;
	seasonId: string;
	seasonTitle: string;
	/** 换源：目标集 id 与展示用的集标题；有值时走「替换」而不是「新增」 */
	replaceEpisodeId?: string;
	replaceEpisodeTitle?: string;
	/** 绑定空集占位：文件名由服务端按集号与官方标题生成，这里只展示目标 */
	slotId?: string;
	slotTitle?: string;
}>();

const isReplace = computed(() => !!props.replaceEpisodeId);
/** 绑占位时用户改文件名没意义（服务端会重命名），提示里要写清楚 */
const isSlot = computed(() => !!props.slotId);

/** 与服务端 `allowedVideoExtensions` 对齐；浏览器认识 `video/*`，mkv/flv 需要显式列出 */
const ACCEPT = 'video/*,.mkv,.flv,.avi,.m4v';
const ACCEPT_HINT = '支持 MP4 / MKV / AVI / FLV / M4V / MOV / WebM，单文件上限 32GB';

type Phase = 'pick' | 'uploading' | 'finishing' | 'done' | 'failed';

const inputRef = ref<HTMLInputElement>();
const phase = ref<Phase>('pick');
const dragging = ref(false);
const file = ref<File | null>(null);
const fileName = ref('');
const error = ref('');
const starting = ref(false);
const percent = ref(0);
const doneBytes = ref(0);
const resumeBytes = ref(0);
const speed = ref(0);

/** 当前会话 id：放弃、续传与并发保护都靠它 */
let uploadId = '';
/** 完成后的结果，`finish()` 用它 resolve 对话框 */
let finalResult: FinalizeVideoResult | null = null;
/** 用户点了放弃：正在进行的请求结束后不再继续下一片 */
let stopped = false;

const busy = computed(() => phase.value === 'uploading' || phase.value === 'finishing');
const canStart = computed(() => !!file.value && !!fileName.value.trim() && !starting.value);

const doneText = computed(() => {
	const total = file.value?.size ?? 0;
	const base = `${formatBytes(doneBytes.value)} / ${formatBytes(total)}`;
	if (phase.value === 'done') {
		return base;
	}
	if (phase.value === 'finishing') {
		return `${base} · 正在校验并落位…`;
	}
	return speed.value ? `${base} · ${formatBytes(speed.value)}/s` : base;
});

function formatBytes(bytes: number) {
	const units = ['B', 'KB', 'MB', 'GB'];
	let value = bytes;
	let index = 0;
	while (value >= 1024 && index < units.length - 1) {
		value /= 1024;
		index++;
	}
	return `${index === 0 ? value : value.toFixed(1)} ${units[index]}`;
}

function adoptFile(next: File | null) {
	if (!next) {
		return;
	}
	file.value = next;
	fileName.value = next.name;
	resumeBytes.value = 0;
	error.value = '';
	// 同一个文件重开对话框时认得上次的会话：键是「季 + 目标集 + 文件名 + 字节数」
	const pending = findPending(props.seasonId, next.name, next.size, props.replaceEpisodeId);
	if (pending) {
		void probeResume(pending.uploadId);
	}
}

async function probeResume(id: string) {
	try {
		const view = await getUploadSession(id);
		const sameTarget = (view.replaceEpisodeId ?? '') === (props.replaceEpisodeId ?? '');
		if (
			view.kind === 'video' &&
			sameTarget &&
			view.fileName === file.value?.name &&
			view.size === file.value?.size
		) {
			uploadId = id;
			resumeBytes.value = view.uploadedBytes;
			doneBytes.value = view.uploadedBytes;
			percent.value = Math.floor((view.uploadedBytes / view.size) * 100);
			return;
		}
	} catch {
		// 404/410：会话过期或服务重启，按新上传处理
	}
	forgetPending(props.seasonId, file.value?.name ?? '', file.value?.size ?? 0, props.replaceEpisodeId);
}

function onChange(event: Event) {
	const input = event.target as HTMLInputElement;
	adoptFile(input.files?.[0] ?? null);
}

function onDrop(event: DragEvent) {
	dragging.value = false;
	adoptFile(event.dataTransfer?.files?.[0] ?? null);
}

/** 单片重试两次：网络抖动不该让整次上传从头再来 */
async function putWithRetry(index: number, chunk: Blob) {
	let lastError: unknown;
	for (let attempt = 0; attempt < 3; attempt++) {
		try {
			return await putUploadChunk(uploadId, index, chunk);
		} catch (err) {
			lastError = err;
			if (attempt < 2) {
				await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
			}
		}
	}
	throw lastError;
}

async function start() {
	const picked = file.value;
	if (!picked) {
		return;
	}
	const name = sanitizeEntryName(fileName.value);
	if (!name) {
		error.value = '这个文件名不能用作视频文件名，请改一个';
		return;
	}
	fileName.value = name;
	stopped = false;
	starting.value = true;
	error.value = '';
	phase.value = 'uploading';

	try {
		let chunkSize: number;
		if (uploadId && resumeBytes.value) {
			// 续传：`chunkSize` 以会话里的为准，不能按本地常量重算偏移
			const view = await getUploadSession(uploadId);
			chunkSize = view.chunkSize;
		} else {
			const created = await createUploadSession({
				kind: 'video',
				seasonId: props.seasonId,
				fileName: name,
				size: picked.size,
				...(props.replaceEpisodeId ? { replaceEpisodeId: props.replaceEpisodeId } : {}),
				...(props.slotId ? { slotId: props.slotId } : {}),
			});
			uploadId = created.uploadId;
			chunkSize = created.chunkSize;
			rememberPending({
				uploadId,
				seasonId: props.seasonId,
				fileName: name,
				size: picked.size,
				chunkSize,
				replaceEpisodeId: props.replaceEpisodeId,
			});
		}

		const total = Math.ceil(picked.size / chunkSize);
		// 续传时从「已收字节」所在的片开始；服务端按偏移校验，重复发已写过的片会被 409 拒掉
		const startIndex = Math.floor(resumeBytes.value / chunkSize);
		doneBytes.value = startIndex * chunkSize;
		let lastAt = Date.now();
		let lastBytes = doneBytes.value;

		for (let index = startIndex; index < total; index++) {
			if (stopped) {
				return;
			}
			const from = index * chunkSize;
			const to = Math.min(from + chunkSize, picked.size);
			await putWithRetry(index, picked.slice(from, to));
			doneBytes.value = to;
			percent.value = Math.min(99, Math.floor((to / picked.size) * 100));
			const now = Date.now();
			if (now > lastAt) {
				speed.value = ((doneBytes.value - lastBytes) * 1000) / (now - lastAt);
				lastAt = now;
				lastBytes = doneBytes.value;
			}
		}

		if (stopped) {
			return;
		}
		phase.value = 'finishing';
		const result = await completeVideoUpload(uploadId);
		percent.value = 100;
		doneBytes.value = picked.size;
		forgetPending(props.seasonId, name, picked.size, props.replaceEpisodeId);
		phase.value = 'done';
		uploadId = '';
		finalResult = result;
	} catch (err) {
		phase.value = 'failed';
		// 与全局提示同一套文案：axios 的英文原文不能直接露给用户
		error.value = getApiErrorMessage(err) || '上传失败';
	} finally {
		starting.value = false;
	}
}

/**
 * 重试：从上次写到的位置接着传。
 *
 * 失败多半是网络抖动或单片被拒，重传整份文件是浪费；`resumeBytes` 设成已收字节，
 * `start()` 会按「已收 / chunkSize」重新定位起始片。
 */
function retry() {
	resumeBytes.value = doneBytes.value;
	void start();
}

function finish() {
	if (finalResult) {
		props.dialog.confirm(finalResult);
	}
}

/** 放弃：删临时文件与会话。正在上传时先叫停循环，请求返回后再删 */
async function abandon() {
	stopped = true;
	if (uploadId) {
		const id = uploadId;
		uploadId = '';
		await deleteUploadSession(id).catch(() => void 0);
	}
	if (file.value) {
		forgetPending(props.seasonId, file.value.name, file.value.size, props.replaceEpisodeId);
	}
	props.dialog.cancel();
}

onBeforeUnmount(() => {
	// 组件被销毁（路由切换等）时不删会话：让它自然过期，用户可能还要续传
	stopped = true;
});
</script>

<style scoped lang="scss" src="./upload-dialog.scss"></style>
