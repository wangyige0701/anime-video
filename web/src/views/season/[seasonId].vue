<template>
	<div class="season-detail">
		<!-- 面包屑：回到所属系列详情页。合并成员的季也回到主系列，避免落在「按系列视图里看不到」的页面上 -->
		<nav class="breadcrumb" aria-label="位置">
			<router-link v-if="seriesId" class="back" :to="seriesPath">
				<el-icon :size="14"><ArrowLeft /></el-icon>
				<span class="back-text">{{ hostTitle || '返回系列' }}</span>
			</router-link>
		</nav>

		<div class="top">
			<DetailImage :images="displayImages" @manage="openImageManage" />
			<div class="info">
				<div class="title-row">
					<TextEditor
						class="title"
						:value="season.value.title"
						:loading="season.value.titleRef"
						:disabled="status.waiting || !editable"
						:show-edit-icon="editable"
						@blur="updateSeasonTitle"
					/>
					<!-- 未配置 AI 或 Bangumi 时不展示入口：点开必然失败，不如引导去设置页 -->
					<SeasonBangumiSync
						v-if="showBangumiSync"
						:season="season.value"
						:series-id="seriesId"
						:series-path="hostSeries?.path ?? ''"
						@applied="handleApplied"
					/>
					<span v-if="hostTitle" class="host" :title="`属于「${hostTitle}」`">{{ hostTitle }}</span>
				</div>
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
			></DetailSeason>
		</el-collapse>

		<VideoBox ref="videoBoxRef" @hide="activeEpisodeId = ''"></VideoBox>
	</div>
</template>

<script setup lang="ts">
import { ArrowLeft } from '@element-plus/icons-vue';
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
import { refreshEmitter } from '@/events/refresh';
import { openDialog } from '@/utils/dialog';
import { uploadSeriesImages, type ImageBatchProgress } from '@/utils/imageUpload';
import { getSeriesImageName } from '@/utils/series';
import { createSeasonProfile, emptyProfile, profileFallbackOf } from '@/utils/seasonProfile';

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
const hostSeries = shallowRef<Series | null>(null);
const activeEpisodeId = ref<string>('');
/** 集列表的 collapse 只有一项，进入页面即展开 */
const activeNames = ref<string[]>([]);

const seriesId = computed(() => (season.value.id ? season.value.seriesId : ''));
const hostTitle = computed(() => hostSeries.value?.title ?? '');
/**
 * 回系列详情的地址。
 *
 * 用拼好的路径而不是 `{ name, params }`：typed-router 给 `router-link` 的 `to` 是字面量联合，
 * 从 `computed` 里出来的对象会被判成「不够具体」；路径形式在同一份类型里允许任意字符串。
 */
const seriesPath = computed(() => {
	const name = hostSeries.value?.name;
	return seriesId.value && name ? `/${seriesId.value}/${name}` : '/';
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

/** 播放器里「最后观看」的集：只在属于本季时标出来 */
const lastEpisodeId = computed(() => {
	const id = playerStore.lastEpisodeId;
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
		createPlaylist({ id: seriesId.value, title: hostTitle.value }, season.value.id ? [season.value] : []),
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
	return await uploadSeriesImages(seriesId.value, hostSeries.value?.path ?? '', files, onProgress);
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
 * 季级 `apply` 只返回「写了哪些字段」，页面需要的是完整 DTO：重取一次后写回本地
 * （同一个缓存实例，页面里的集列表也会跟着更新）。同时广播一次全量列表——
 * 首页按季视图的卡片标题、日期与封面都取自季资料，不广播就会停在同步前。
 */
async function handleApplied() {
	const dto = await getSeasonById(season.value.id);
	season.value.syncFromDto(dto);
	refreshEmitter.emit('series', await Series.getAllSeries());
}

function play(episode: Episode) {
	if (!episode.id || !videoBoxRef.value) {
		return;
	}
	activeEpisodeId.value = episode.id;
	videoBoxRef.value.openAndPlay({
		seriesTitle: hostTitle.value,
		seriesId: seriesId.value,
		seasonTitle: season.value.title || '',
		seasonId: season.value.id || '',
		episodeTitle: episode.title || '',
		episodeId: episode.id,
		episodeKind: episode.kind,
		videoPath: episode.path || '',
	});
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
		playerStore.setSeriesId(season.value.seriesId);
		playerStore.setSeasonId(season.value.id);
		// 系列只用于回落与面包屑：失败不该让整页打不开，缺省时回落为空即可
		hostSeries.value = await useVideoStore()
			.getSeriesDetail(season.value.seriesId)
			.catch(() => null);
		status.offWaiting();
	} catch (error) {
		// 季可能已被删除或改名：回首页，而不是落到系列详情页（那里没有这个季）
		router.replace({ name: WebRoute.INDEX, replace: true });
	}
});

onBeforeUnmount(() => {
	playerStore.reset();
});
</script>

<style scoped lang="scss">
@use '@/scss/mixin/device.scss' as device;
@use 'sass:map';
@use '@/scss/token.scss' as token;

.season-detail {
	--padding: 50px;
	width: 100%;
	padding-left: var(--padding);
	padding-right: calc(token.$menu-width + token.$main-padding + var(--padding));
}

.breadcrumb {
	margin-bottom: 16px;

	.back {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		max-width: 100%;
		color: token.$text-color-secondary;
		font-size: 0.875rem;
		text-decoration: none;
		transition: color 0.2s ease;

		&:hover {
			color: map.get(token.$theme, 'l-9');
		}
	}

	.back-text {
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}
}

.top {
	display: flex;
	flex-direction: row;
	flex-wrap: nowrap;
	gap: 20px;
	margin-bottom: 30px;

	.info {
		display: flex;
		flex-direction: column;
		gap: 15px;
		flex: 1;
		min-width: 0;
		color: token.$text-color-secondary;
		font-size: 1rem;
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

	// 所属系列只是定位信息，比标题低一级，且不参与点击
	.host {
		flex: 0 1 auto;
		min-width: 0;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
		color: map.get(token.$theme, 'l-6');
		font-size: 0.875rem;
	}
}

.list {
	border: 0;
}

@include device.mobile {
	.season-detail {
		--padding: #{token.$mobile-padding};
		padding-right: var(--padding);
	}

	.top {
		gap: 12px;
		margin-bottom: 14px;

		.info {
			gap: 8px;
			font-size: 0.875rem;
		}

		.title {
			font-size: 1.15rem;
		}

		.title-row {
			flex-wrap: wrap;
			gap: 6px;
		}

		/**
		 * 窄屏不显示所属系列标签：面包屑已经写了系列名，再挂一个只会把标题压成三行
		 * （实测 375px 下标题列只剩一半宽度）。
		 */
		.host {
			display: none;
		}
	}

	.description-block {
		margin-bottom: 18px;
	}
}
</style>
