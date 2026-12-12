<template>
	<div class="image-manage">
		<div class="toolbar">
			<p class="hint">
				{{
					props.merged
						? '拖动缩略图调整顺序，主系列与合并系列的图片一起排序。'
						: '拖动缩略图调整顺序，第一张是封面。'
				}}
			</p>
			<!--
				上传入口与排序面板同一个弹窗：图集就是「有哪些图 + 什么顺序」，
				分成两个入口会让人以为上传之后还得再找地方排序。
			-->
			<el-tooltip
				v-if="props.upload"
				:content="uploadTitle"
				placement="top"
				:show-after="300"
				:hide-after="0"
				:enterable="false"
			>
				<label class="upload" :class="{ busy: uploading }">
					<el-icon :size="14"><UploadFilled /></el-icon>
					<span>{{ uploadLabel }}</span>
					<input
						class="file"
						type="file"
						multiple
						:accept="ACCEPT"
						:disabled="uploading"
						@change="onPickImages"
					/>
				</label>
			</el-tooltip>
		</div>
		<el-scrollbar max-height="52vh">
			<div v-if="!images.length" class="empty">
				{{ props.upload ? '还没有图片。上传一张作为封面，或先去条目同步下载。' : '还没有图片。' }}
			</div>
			<div v-else ref="listRef" class="grid">
				<div v-for="(image, index) in images" :key="image" class="item">
					<img class="thumb" :src="getImageUrl(getSeriesPath(image))" alt="" draggable="false" />
					<span class="order">{{ index + 1 }}</span>
				</div>
			</div>
		</el-scrollbar>
		<p v-if="props.upload" class="upload-hint">上传的图片会立即进入系列目录，这里排好的顺序点「保存」后生效。</p>
	</div>
</template>

<script setup lang="ts">
import type { DialogManager } from '@/utils/dialog';
import type { ImageBatchProgress, ImageBatchResult } from '@/utils/imageUpload';
import { UploadFilled } from '@element-plus/icons-vue';
import { ElMessage } from 'element-plus';
import { getSeriesPath, mergeUnique } from '@/utils/series';
import { getImageUrl } from '~shared/server-route-config';
import { IMAGE_UPLOAD_MAX } from '@/utils/imageUpload';
import { triggerRef } from 'vue';
import { useDraggable } from 'vue-draggable-plus';

/**
 * 图片管理面板：上传 + 排序。
 *
 * 只负责拖拽、上传交互与「保存」，写入通过调用方传入的回调完成：
 * 面板挂在独立的应用里，拿不到详情页的 provide，也拿不到路由，
 * 因此合并组、季图集与系列图集的差异（提交哪个接口）由调用方决定，面板本身不判断。
 */
const props = withDefaults(
	defineProps<{
		/** 初始顺序，绝对路径（与 `series.images` 一致） */
		images: string[];
		/** 是否来自合并组，只影响提示文案 */
		merged?: boolean;
		/** 写入顺序，返回是否成功；失败时数据层已回滚，面板保持打开 */
		commit: (images: string[]) => Promise<boolean>;
		/**
		 * 上传图片。返回的 `images` 必须是绝对路径（与 `series.images` 一致），
		 * 面板把它们追加到本地顺序末尾，用户接着拖到想要的位置。
		 * 不传时不渲染上传入口（如季图集这类没有直接落根目录的场景）。
		 */
		upload?: (files: File[], onProgress: (progress: ImageBatchProgress) => void) => Promise<ImageBatchResult>;
		dialog: DialogManager<string[]>;
	}>(),
	{
		merged: false,
	},
);

/** 与服务端 `allowedImageExtensions` 对齐；服务端还会按 magic bytes 再判一次 */
const ACCEPT = '.jpg,.jpeg,.png,.webp,.gif';

const listRef = useTemplateRef('listRef');
const status = useVueStatusRef('saving');
/**
 * 本地顺序镜像：拖拽库原地调整数组，用 shallowRef 时必须显式 triggerRef
 * 才能让序号标签跟着重排。字符串项没有循环引用，直接原样返回即可。
 */
const images = shallowRef<string[]>([...props.images]);

useDraggable(listRef, images, {
	animation: 180,
	ghostClass: 'item-ghost',
	clone: (image) => image,
	onEnd() {
		triggerRef(images);
	},
});

/** 上传状态：进行中时按钮不可再点，文案换成进度 */
const uploading = ref(false);
const progress = ref<ImageBatchProgress | null>(null);

const uploadLabel = computed(() => {
	if (!uploading.value || !progress.value) {
		return '上传图片';
	}
	const { done, total } = progress.value;
	// 正在传的那张算作「未完成」，进度读起来才和上传行为对得上
	return `上传中 ${Math.min(done + 1, total)}/${total}`;
});

const uploadTitle = computed(() => {
	const progressInfo = progress.value;
	if (!uploading.value || !progressInfo) {
		return `选择图片上传（一次最多 ${IMAGE_UPLOAD_MAX} 张）`;
	}
	const percent = progressInfo.fileSize ? Math.floor((progressInfo.fileBytes / progressInfo.fileSize) * 100) : 0;
	return `${progressInfo.fileName} · ${percent}%`;
});

/** 页脚只保留「取消 / 保存」：排序是即时可见的，不需要分步流程 */
props.dialog.setButtons([
	{ key: 'cancel', content: '取消', onClick: () => props.dialog.cancel() },
	{
		key: 'save',
		content: '保存',
		type: 'primary',
		onClick: () => void save(),
	},
]);

async function save() {
	if (status.saving || uploading.value) {
		return;
	}
	status.onSaving();
	// 请求期间禁止关闭：结果要写回这个视图，关掉就再也看不到失败提示了
	props.dialog.unclosable();
	try {
		const ordered = [...images.value];
		if (await props.commit(ordered)) {
			props.dialog.confirm(ordered);
		}
	} finally {
		status.offSaving();
		props.dialog.closable();
	}
}

/**
 * 上传选中的图片。
 *
 * 成功后把新图追加到本地顺序末尾（`mergeUnique` 去重）：服务端此时已经写进图集，
 * 面板里的顺序只是「准备提交的顺序」，用户点「保存」才覆盖落库。
 * 单张失败只提示，不让整批回滚——成功的那几张已经在目录里了。
 */
async function onPickImages(event: Event) {
	const input = event.target as HTMLInputElement;
	const picked = [...(input.files ?? [])];
	// 清空 value，否则再次选同一个文件不会触发 change
	input.value = '';
	if (!picked.length || !props.upload || uploading.value) {
		return;
	}
	if (picked.length > IMAGE_UPLOAD_MAX) {
		ElMessage.warning(`一次最多上传 ${IMAGE_UPLOAD_MAX} 张，已取前 ${IMAGE_UPLOAD_MAX} 张`);
		picked.length = IMAGE_UPLOAD_MAX;
	}

	uploading.value = true;
	progress.value = { done: 0, total: picked.length, fileName: '', fileBytes: 0, fileSize: 0 };
	try {
		const result = await props.upload(picked, (next) => {
			progress.value = next;
		});
		if (result.images.length) {
			images.value = mergeUnique(images.value, result.images);
			triggerRef(images);
			ElMessage.success(`已上传 ${result.images.length} 张，拖到合适位置后点「保存」`);
		}
		for (const failure of result.failed) {
			ElMessage.warning(`${failure.fileName || '图片'}：${failure.message}`);
		}
	} catch (error) {
		ElMessage.error(error instanceof Error ? error.message : '上传失败');
	} finally {
		uploading.value = false;
		progress.value = null;
	}
}
</script>

<style scoped lang="scss">
@use 'sass:map';
@use '@/scss/token.scss' as token;
@use '@/scss/mixin/text.scss' as text;

.hint {
	flex: 1;
	margin: 0;
	@include text.text(0.8125rem, 1.5, map.get(token.$theme, 'l-7'));
}

// 标题行：说明在左、上传在右。上传是这一屏唯一的写入口，不能藏在网格下面
.toolbar {
	display: flex;
	align-items: center;
	gap: 12px;
	margin-bottom: 10px;
}

/**
 * 上传按钮：`label` 包一个隐藏 input，点哪都触发选文件。
 *
 * 进行中时禁用并换成进度文案；`.busy` 只改光标与透明度，不改尺寸——
 * 按钮宽度变化会让整行抖动。
 */
.upload {
	flex: none;
	display: inline-flex;
	align-items: center;
	gap: 5px;
	padding: 5px 12px;
	border: 1px solid map.get(token.$theme, 'l-3');
	border-radius: 999px;
	color: map.get(token.$theme, 'l-8');
	cursor: pointer;
	font-size: 0.75rem;
	transition:
		color 0.15s ease,
		border-color 0.15s ease;

	&:hover {
		border-color: map.get(token.$theme, 'primary');
		color: map.get(token.$theme, 'l-9');
	}

	&.busy {
		cursor: progress;
		opacity: 0.7;
	}
}

.file {
	display: none;
}

.empty {
	padding: 40px 0;
	text-align: center;
	@include text.text(0.8125rem, 1.6, map.get(token.$theme, 'l-6'));
}

// 上传的语义必须写清楚：图已经进了目录，这里的顺序要保存才生效
.upload-hint {
	margin: 10px 0 0;
	@include text.text(0.75rem, 1.5, map.get(token.$theme, 'l-6'));
}

.grid {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(110px, 1fr));
	gap: 10px;
	padding: 2px;
}

.item {
	cursor: grab;
	position: relative;
	aspect-ratio: 3 / 4;
	overflow: hidden;
	border: 1px solid map.get(token.$theme, 'l-3');
	border-radius: 8px;
	background-color: map.get(token.$theme, 'd-5');
	&:active {
		cursor: grabbing;
	}
}

.thumb {
	width: 100%;
	height: 100%;
	object-fit: cover;
	// 原生图片拖拽会抢走 pointermove，拖拽全靠 SortableJS 自己处理
	-webkit-user-drag: none;
	user-select: none;
}

// 序号标在右下角：顺序是唯一语义，必须一眼可读，且不能挡住图片主体
.order {
	position: absolute;
	right: 6px;
	bottom: 6px;
	min-width: 18px;
	padding: 0 4px;
	border-radius: 9px;
	background-color: rgba(#000, 0.62);
	text-align: center;
	@include text.text(0.6875rem, 1.5, #fff);
}

.item-ghost {
	opacity: 0.5;
}
</style>
