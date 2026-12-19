<template>
	<div class="season-detail">
		<!-- 窄屏：大标题独占一行，压在海报上方；宽屏标题仍在右侧信息列里 -->
		<div v-if="isMobile" class="title-row mobile-title">
			<TextEditor
				class="title"
				:value="season.value.title"
				:loading="season.value.titleRef"
				:disabled="status.waiting || !editable"
				:show-edit-icon="editable"
				@blur="updateSeasonTitle"
			/>
		</div>

		<div class="top">
			<DetailImage :images="displayImages" :loading="status.waiting" @manage="openImageManage" />
			<div class="info">
				<div v-if="!isMobile" class="title-row">
					<!--
						回主系列：合并成员的季也指向主系列，避免落到「按系列视图里看不到」的页面。
						放在标题行里而不是上面单独一行——它和标题同高，不额外占位；
						文案是「主系列」而不是系列名（标题就在右边）；窄屏整块不渲染，改走下面的 `host-link`。
					-->
					<router-link
						v-if="mainSeriesId"
						class="back"
						:to="seriesPath"
						:title="hostTitle ? `返回主系列「${hostTitle}」` : '返回主系列'"
					>
						<el-icon :size="14"><ArrowLeft /></el-icon>
						<span class="back-text">主系列</span>
					</router-link>
					<TextEditor
						class="title"
						:value="season.value.title"
						:loading="season.value.titleRef"
						:disabled="status.waiting || !editable"
						:show-edit-icon="editable"
						@blur="updateSeasonTitle"
					/>
					<!-- 未配置 AI 或 Bangumi 时不展示入口：点开必然失败，不如引导去设置页 -->
					<!-- 季级同步写的是这一季自己的资料与图集：系列 id 用归属系列，
					     图片下载也要落在它的 `.img`，不能用展示入口的主系列 -->
					<SeasonBangumiSync
						v-if="showBangumiSync"
						:season="season.value"
						:series-id="ownerSeriesId"
						:series-path="hostSeries?.path ?? ''"
						@applied="handleApplied"
					/>
				</div>
				<!--
					窄屏的「回主系列」：放在海报右侧信息列顶部。
					不进顶栏（箭头 + 顶栏位置看起来就是系统返回），也不塞进标题行
					（390px 下会把标题压成一列字）。宽屏不渲染——那里标题行有 `← 主系列` 胶囊。
				-->
				<router-link
					v-if="isMobile && mainSeriesId && hostTitle"
					class="host-link"
					:to="seriesPath"
					:title="`前往主系列「${hostTitle}」`"
				>
					<span class="host-label">主系列</span>
					<span class="host-name">{{ hostTitle }}</span>
					<el-icon class="host-arrow" :size="12"><ArrowRight /></el-icon>
				</router-link>
				<!-- 类型 / 状态 / 上线时间：与系列详情页同一套控件，写入目标换成季资料接口 -->
				<DetailMetadata />
				<DetailDescription v-if="!isMobile" :profile="profile" :disabled="status.waiting" />
			</div>
		</div>

		<DetailDescription v-if="isMobile" class="description-block" :profile="profile" :disabled="status.waiting" />

		<!--
			集列表复用系列详情页的季面板：整页只有这一季，因此只关掉「拖拽季顺序」，
			折叠标题（季名 + 集数）保留——它是这组集的标题行，也承载吸顶与收起。
		-->
		<el-collapse v-model="activeNames" class="list">
			<DetailSeason
				v-if="season.value.id"
				:season="season.value"
				:active-episode-id="activeEpisodeId"
				:last-episode-id="lastEpisodeId"
				:sortable="false"
				@play="play"
				@replaced="handleReplaced"
			></DetailSeason>
		</el-collapse>

		<!-- 路由滑动过渡会位移页面根元素：fixed 浮层 Teleport 到 body，才不会被 transform 包含块困住 -->
		<Teleport to="body">
			<VideoBox ref="videoBoxRef" @hide="activeEpisodeId = ''"></VideoBox>
		</Teleport>
	</div>
</template>

<script setup lang="ts">
import { ArrowLeft, ArrowRight } from '@element-plus/icons-vue';
import type { Episode } from '@/data/episode';
import { Season } from '@/data/season';
import { Series } from '@/data/series';
import { getSeasonById } from '@/api/season';
import { useVideoStore } from '@/stores/video';
import { WebRoute } from '~shared/web-route-config';
import router from '@/router';
import VideoBox from '@/components/detail/VideoBox.vue';
import DetailImage from '@/components/detail/DetailImage.vue';
import DetailMetadata from '@/components/detail/DetailMetadata.vue';
import DetailDescription from '@/components/detail/DetailDescription.vue';
import DetailSeason from '@/components/detail/DetailSeason.vue';
import DetailImageManage from '@/components/detail/DetailImageManage.vue';
import SeasonBangumiSync from '@/components/detail/SeasonBangumiSync.vue';
import { DETAIL_PROFILE, PLAYER_PLAYLIST } from '@/config/symbol';
import { createPlaylist } from '@/player/playlist';
import { useEditable } from '@/utils/permission';
import { useDeviceStore } from '@/stores/device';
import { usePlayerStore } from '@/stores/player';
import { useSettingsStore } from '@/stores/settings';
import type { ReplaceVideoInfo } from '@/@types/upload';
import { applyIdMap } from '@/utils/idMigration';
import { getStorageDatabase } from '@/storage';
import { ElMessage } from 'element-plus';
import { refreshEmitter } from '@/events/refresh';
import { openDialog } from '@/utils/dialog';
import { uploadSeriesImages, type ImageBatchProgress } from '@/utils/imageUpload';
import { getSeriesImageName } from '@/utils/series';
import { createSeasonProfile, emptyProfile, profileFallbackOf } from '@/utils/seasonProfile';
import { createVideoPlayData } from '@/utils/videoPlay';
import { mainSeriesIdOf } from '@/utils/seriesMain';

definePage({
	name: 'Season',
});

/**
 * 季详情页 `/season/:seasonId`。
 *
 * 内容与系列详情页的一个季面板一致，但整页只有这一季：头图是季图集（空时回落系列首图），
 * 标题 / 简介 / 类型 / 状态 / 上线时间可编辑（走季资料接口），集列表复用季面板，
 * 播放列表只包含本季的集（跨季连播属于系列页的语义）。
 */
const route = useRoute(WebRoute.SEASON);
const seasonId = route.params.seasonId;
/**
 * URL 末段是季标题：与系列详情页 `/:seriesId/:name` 一致，地址栏里能认出是哪一季，
 * 浏览器标签页标题也直接用它。数据加载后若标题被改名，由页面自己替换这条地址。
 */
const name = route.params.name;
route.meta.setTitle!(name);

const { isMobile } = storeToRefs(useDeviceStore());
const playerStore = usePlayerStore();
const settingsStore = useSettingsStore();
/** 季资料与集标题都是写操作：手机与只读设备上只读 */
const editable = useEditable();
/** Bangumi 同步要读写服务端片库的季集标题，手机与只读设备上连入口都不给 */
const showBangumiSync = computed(() => editable.value && settingsStore.syncAvailable);
const status = useVueStatusRef('waiting').onWaiting();
const videoBoxRef = useTemplateRef('videoBoxRef');

const season = shallowReactive<{ value: Season }>({ value: {} as Season });
/**
 * 地址末段始终是真实季标题。
 *
 * 两个来源会让它对不上：旧链接重定向过来时末段是占位「季」；用户改完季标题后原值过期。
 * 数据到位就用 `replace` 纠正一次，地址栏与浏览器标题都是可读的季名。
 */
watch(
	() => season.value.title,
	(title) => {
		if (!title) {
			return;
		}
		route.meta.setTitle!(title);
		if (title === String(route.params.name ?? '')) {
			return;
		}
		void router.replace({ name: WebRoute.SEASON, params: { seasonId, name: title } });
	},
	{ immediate: true },
);

const hostSeries = shallowRef<Series | null>(null);
/**
 * 展示入口的主系列。
 *
 * 合并组的成员系列在首页列表里不可见，但它的季可能单独成卡并进到这一页。播放记录、
 * 历史与「返回主系列」都必须落在主系列：用成员 id 记录时，系列详情页（按主系列记录）
 * 读不到同一集，同一集在两页的进度、最近观看与历史条目会各存一份。
 * 反查规则与首页 `buildEntries()` 共用 `utils/seriesMain.ts`，不在这里另推一遍。
 */
const mainSeries = shallowRef<Series | null>(null);
const activeEpisodeId = ref<string>('');
/** 集列表的 collapse 只有一项，进入页面即展开 */
const activeNames = ref<string[]>([]);

/** 季归属的系列（合并时是成员系列）：取数据、刷新与图片上传都按它走 */
const ownerSeriesId = computed(() => (season.value.id ? season.value.seriesId : ''));
/** 播放记录、历史与返回链接用的主系列 id；不是成员时与归属系列相同 */
const mainSeriesId = computed(() => mainSeries.value?.id || ownerSeriesId.value);
/** 主系列标题：返回入口、播放器标题与播放列表都显示它，不显示成员自己的名字 */
const hostTitle = computed(() => mainSeries.value?.title || hostSeries.value?.title || '');

/**
 * 回系列详情的地址。
 *
 * 用拼好的路径而不是 `{ name, params }`：typed-router 给 `router-link` 的 `to` 是字面量联合，
 * 从 `computed` 里出来的对象会被判成「不够具体」；路径形式在同一份类型里允许任意字符串。
 * 合并成员的季指回**主系列**（成员系列在列表里没有入口）；主系列未取到时退回归属系列。
 */
const seriesPath = computed(() => {
	const id = mainSeriesId.value;
	const name = mainSeries.value?.name ?? hostSeries.value?.name;
	return id && name ? `/${id}/${name}` : '/';
});

/**
 * 详情页展示的图片：季图集 → 系列图集 → 同系列其它季的首图。
 *
 * 与 `entries.ts` 的封面回落同一套顺序，只是这里要整组（轮播）而不是首图；
 * 否则会出现「首页卡片有图、点进来空白」。
 */
const displayImages = computed(() => {
	const own = season.value.images ?? [];
	if (own.length) {
		return [...own];
	}
	const series = hostSeries.value;
	if (series?.images?.length) {
		return [...series.images];
	}
	const other = series?.seasons?.find((item) => item.images?.length);
	return other ? [...other.images] : [];
});

/**
 * 资料表面：季字段为空时回落到所属系列（只影响展示，编辑仍写季字段）。
 *
 * 控件只认 `EditableProfile`，系列详情页直接传 `Series`，这里传季 + 回落来源。
 */
const profile = computed(() => {
	// 首帧还没有季数据：给控件一个空实现，既不会读到未加载的字段，也不会误发请求
	if (!season.value.id) {
		return emptyProfile();
	}
	return createSeasonProfile(season.value, profileFallbackOf(hostSeries.value ?? {}));
});

/** 进入页面时从 series_state 恢复的「上次看到」：没有实时记录时的兜底，与系列详情页一致 */
const storedLastEpisodeId = ref<string>('');

/** 播放器里「最后观看」的集：实时记录优先，其次是进入页面时恢复的值；只在属于本季时标出来 */
const lastEpisodeId = computed(() => {
	const id = playerStore.lastEpisodeId || storedLastEpisodeId.value;
	return season.value.episodes?.some((episode) => episode.id === id) ? id : '';
});

// 季详情页只有资料，没有系列领域对象：只 provide 资料表面
provide(
	DETAIL_PROFILE,
	computed(() => profile.value),
);

/** 播放列表只含本季：季详情页的「连续观看」就该停在这一季 */
provide(
	PLAYER_PLAYLIST,
	computed(() =>
		createPlaylist({ id: mainSeriesId.value, title: hostTitle.value }, season.value.id ? [season.value] : []),
	),
);

/**
 * 提交季标题。
 *
 * 允许清空：服务端会还原为默认标题（季目录名），数据层用返回值同步本地值，
 * 因此这里不做非空校验，内容未变化时也不发请求。
 */
async function updateSeasonTitle(value: string) {
	const title = value.trim();
	if (title === season.value.title) {
		return;
	}
	await season.value.updateTitle(title);
}

/**
 * 上传图片。
 *
 * 图片一律落在**系列目录**的 `.img`（服务端按 `seriesId` 反查），季图集存的只是引用；
 * 本页的面板上传后会立刻出现在顺序里，点「保存」才把引用写进本季图集。
 */
async function uploadImages(files: File[], onProgress: (progress: ImageBatchProgress) => void) {
	// 必须是归属系列而不是主系列：图片落在本季所在系列的 `.img`，季图集引用相对它
	return await uploadSeriesImages(ownerSeriesId.value, hostSeries.value?.path ?? '', files, onProgress);
}

/**
 * 打开图片管理面板：上传 + 本季图集顺序。
 *
 * 面板里的图片是**绝对路径**（与展示层一致），而季图集接口收的是 `.img/` 引用，
 * 提交前必须逐项转换——反斜杠形式的 `.img\a.jpg` 会被服务端的 `isImageReference()`
 * 整条丢弃，请求仍返回 200，表现成「排完序刷新又回弹」。
 */
async function openImageManage() {
	if (status.waiting) {
		return;
	}
	try {
		await openDialog<string[]>({
			component: DetailImageManage,
			title: '管理本季图片',
			dialogProps: { width: '720px' },
			componentProps: {
				images: [...displayImages.value],
				upload: uploadImages,
				commit: async (images: string[]) => {
					const directory = hostSeries.value?.path ?? '';
					if (!directory) {
						return false;
					}
					try {
						await season.value.updateImages(images.map((image) => getSeriesImageName(directory, image)));
						return true;
					} catch {
						// 失败提示由 API 拦截器统一给出，面板保持打开
						return false;
					}
				},
			},
		});
	} catch {
		// 取消/关闭是正常路径
	}
}

/**
 * 同步写入后刷新这一季。
 *
 * 季级 `apply` 只返回「写了哪些字段」，页面需要的是完整 DTO：重取一次写回本地
 * （同一个缓存实例）。`syncFromDto()` 连集列表一起覆盖——同步改的就是集标题、类型与集号，
 * 只写季字段会让集行停在同步前。同时广播一次全量列表：首页按季视图的卡片标题、日期与封面
 * 都取自季资料，不广播就会停在同步前。
 */
async function handleApplied() {
	const dto = await getSeasonById(season.value.id);
	season.value.syncFromDto(dto);
	refreshEmitter.emit('series', await Series.getAllSeries());
}

/**
 * 换源成功。
 *
 * 与系列详情页同一套收尾：新文件名变了、集 id 就跟着变，本地播放进度还挂在旧 id 上，
 * 必须**立刻**应用服务端带回的映射；随后重取这一季（换源只动本季，不必重取整个系列）。
 * 正在播的正好是被替换的那一集时要先关掉播放器——旧文件已经不在原位。
 */
async function handleReplaced(info: ReplaceVideoInfo) {
	try {
		await applyIdMap(await getStorageDatabase(), info.idMapPatch);
	} catch {
		// 映射失败只影响旧记录能否点开，不能让已经成功的换源变成「操作失败」
	}
	if (activeEpisodeId.value === info.oldEpisodeId) {
		void videoBoxRef.value?.close();
		activeEpisodeId.value = '';
	}
	// 映射刚落库，重新读一次「最后观看」：被换的正好是那一集时，标注要跟着新 id 走
	const lastEpisodeIdValue = await playerStore.getLastEpisodeId();
	if (lastEpisodeIdValue) {
		storedLastEpisodeId.value = lastEpisodeIdValue;
	}
	// 换源改的是「本系列的数据」：集 id 与季资料都变了，缓存的系列对象还是旧的。
	// 先清缓存重拉系列，再从新系列里取本季——只重取本季会让系列页头/季列表停在换源前。
	// 刷新的是**归属系列**（季与集都在它下面），不是展示入口的主系列。
	const next = await useVideoStore()
		.refreshSeries(ownerSeriesId.value)
		.catch(() => null);
	if (!next) {
		// 数据已经写进库，只是这一页没法立刻重取：说清楚，别让用户以为换源失败
		ElMessage.warning('片源已更换，但页面数据刷新失败，请手动刷新');
		return;
	}
	const refreshed = next.seasons.find((item) => item.id === season.value.id);
	if (refreshed) {
		season.value = refreshed;
	} else {
		// 极端情况：扫描后季 id 变了（目录被整体改名），退回按接口重取一次
		season.value = new Season(await getSeasonById(season.value.id));
	}
	// 首页按季视图的卡片取自季资料：不广播就会停在换源前
	refreshEmitter.emit('series', await Series.getAllSeries());
	ElMessage.success(
		info.trashed ? '片源已更换，旧文件已移入回收目录' : '片源已更换（旧文件移动失败，已保留在原目录）',
	);
}

/**
 * 全局刷新完成：重取这一季。
 *
 * 刷新接口重扫的是季所在目录，服务端数据已经是新的，页面手里的季实例还是旧的
 * （`refreshSeries()` 会把季/集缓存一起删掉，旧实例不会自更新）；不重取就看不到
 * 刚下载完的集。只认自己归属系列的通知：季页的播放作用域挂在主系列上，
 * 那个系列刷新与本页无关。
 */
async function handleRefreshed(event: { seriesId: string }) {
	if (!season.value.id || event.seriesId !== season.value.seriesId) {
		return;
	}
	const dto = await getSeasonById(season.value.id).catch(() => null);
	if (!dto) {
		return;
	}
	season.value = new Season(dto);
	hostSeries.value = await useVideoStore()
		.getSeriesDetail(season.value.seriesId)
		.catch(() => hostSeries.value);
}

refreshEmitter.on('refreshed', handleRefreshed);

function play(episode: Episode) {
	if (!episode.id || !videoBoxRef.value) {
		return;
	}
	activeEpisodeId.value = episode.id;
	videoBoxRef.value.openAndPlay(
		createVideoPlayData({
			// 记录按**主系列**落库：合并成员的季在系列详情页是按主系列写的，
			// 这里用成员 id 会让同一集在两页各存一份进度与「最近观看」
			series: { id: mainSeriesId.value, title: hostTitle.value },
			season: { id: season.value.id, title: season.value.title },
			episode,
		}),
	);
}

onMounted(async () => {
	// 与详情请求并行：同步入口只依赖设置状态，不必等它返回再加载页面
	// 手机与只读设备不开放同步，也就不必拉设置：该接口只接受本机来源，拉了只会弹一次 403
	if (editable.value) {
		void settingsStore.ensure();
	}
	try {
		const info = await getSeasonById(seasonId);
		season.value = new Season(info);
		activeNames.value = [season.value.id];
		route.meta.setTitle!(season.value.title);
		// 刷新按钮按季的**归属系列**扫描：播放作用域的 seriesId 是主系列，
		// 季被合并进别的系列时按主系列刷新会扫到另一个目录，这一季不会有任何变化
		useVideoStore().setRefreshTarget(season.value.seriesId);
		// 归属系列用来取资料回落与头图；主系列用来落播放记录、历史与返回链接。
		// 两者并行：主系列反查要全量列表（首页通常已加载，直接打开季页时会补一次请求），
		// 失败都不该让整页打不开，缺省时各自回落到对方。
		const [members, host] = await Promise.all([
			Series.getAllSeries().catch(() => []),
			useVideoStore()
				.getSeriesDetail(season.value.seriesId)
				.catch(() => null),
		]);
		hostSeries.value = host;
		const mainId = mainSeriesIdOf(members, season.value.seriesId);
		mainSeries.value = members.find((item) => item.id === mainId) ?? null;
		// 记录作用域先落到主系列：随后的 `getLastEpisodeId()` 才能读到系列详情页写的那一条
		playerStore.setSeriesId(mainId);
		playerStore.setSeasonId(season.value.id);
		const lastEpisodeIdValue = await playerStore.getLastEpisodeId();
		if (lastEpisodeIdValue) {
			storedLastEpisodeId.value = lastEpisodeIdValue;
		}
		status.offWaiting();
	} catch (error) {
		// 季可能已被删除或改名：回首页，而不是落到系列详情页（那里没有这个季）
		router.replace({ name: WebRoute.INDEX, replace: true });
	}
});

onBeforeUnmount(() => {
	refreshEmitter.off('refreshed', handleRefreshed);
	playerStore.reset();
});
</script>

<style scoped lang="scss">
@use '@/scss/mixin/device.scss' as device;
@use '@/scss/mixin/detail-shell.scss' as shell;
@use 'sass:map';
@use '@/scss/token.scss' as token;

.season-detail {
	@include shell.root;
}

.title-row .back {
	flex: 0 0 auto;
	// 标题行是 baseline 对齐（标题字大，按基线排才不飘）；胶囊里是图标 + 小字，
	// 必须自己垂直居中，否则会被标题的基线拽偏，图标看着比文字高一截
	align-self: center;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	gap: 4px;
	height: 32px;
	padding: 0 12px;
	border: 1px solid map.get(token.$theme, 'd-1');
	border-radius: 999px;
	color: token.$text-color-secondary;
	font-size: 0.8125rem;
	// 行高归零到 1：默认的 1.5 行高会让文字下沉，与居中的图标错开
	line-height: 1;
	text-decoration: none;
	transition:
		border-color 0.15s,
		color 0.15s;

	// el-icon 默认按 line-height 参与内联排版，同样压到 1 才和文字同一中轴
	.el-icon {
		display: inline-flex;
		align-items: center;
		line-height: 1;
	}

	.back-text {
		line-height: 1;
	}

	&:hover {
		border-color: map.get(token.$theme, 'l-7');
		color: map.get(token.$theme, 'l-9');
	}
}

.host-link {
	display: inline-flex;
	align-items: center;
	gap: 6px;
	max-width: 100%;
	align-self: flex-start;
	font-size: 0.8125rem;
	line-height: 1.4;
	text-decoration: none;

	.host-label {
		flex: 0 0 auto;
		padding: 1px 6px;
		border-radius: 4px;
		background-color: rgba(255, 255, 255, 0.12);
		color: token.$text-color-secondary;
	}

	/**
	 * 系列名是链接：常驻下划线 + 正文主色。
	 *
	 * 不用主题的 `primary`：页面背景本身就是主色系，紫色文字压上去几乎看不见，
	 * 反而更像灰掉的标签。下划线才是「能点」的关键信号。
	 */
	.host-name {
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
		color: token.$text-color-primary;
		text-decoration: underline;
		text-underline-offset: 2px;
	}

	.host-arrow {
		flex: 0 0 auto;
		color: token.$text-color-primary;
	}
}

.top {
	@include shell.top;

	.info {
		@include shell.info;
	}
}

.title-row {
	display: flex;
	align-items: baseline;
	gap: 12px;
	min-width: 0;
}

.title {
	flex: 1;
	min-width: 0;
	color: token.$text-color-primary;
	font-size: 1.6rem;
	// 标题字号较大，编辑图标跟随会过大，单独收敛到正文尺寸
	:deep(.edit) {
		font-size: 1rem;
	}
}

.list {
	border: 0;
}

@include device.mobile {
	.season-detail {
		@include shell.root-mobile;
	}

	/**
	 * 窄屏：标题单独提到 `.top` 前面，约占整宽一行；海报与右侧信息列保持左右布局
	 * （信息列里是主系列入口与元数据卡片）。只有信息列内部竖排，整块不再改成竖排。
	 */
	.top {
		@include shell.top-mobile;
	}

	.mobile-title {
		margin-bottom: 12px;
	}

	.title {
		font-size: 1.15rem;
	}

	.title-row {
		flex-wrap: wrap;
		gap: 6px;
	}

	/** 窄屏不渲染标题行的胶囊：它挤在标题旁会把标题压成一列字，回系列走 `host-link` */
	.title-row .back {
		display: none;
	}

	.description-block {
		margin-bottom: 18px;
	}
}
</style>
