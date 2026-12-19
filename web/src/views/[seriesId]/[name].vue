<template>
	<div class="detail">
		<!-- 窄屏：大标题独占一行，压在海报上方；宽屏标题仍在右侧信息列里 -->
		<div v-if="isMobile" class="title-row mobile-title">
			<TextEditor
				class="title"
				:value="series.value.title"
				:loading="series.value.titleRef"
				:disabled="status.waiting || !editable"
				:show-edit-icon="editable"
				@blur="updateSeriesTitle"
			/>
			<!-- 收藏只存本机，手机与只读设备同样可用，因此不受 `editable` 限制 -->
			<DetailCollect :series-id="series.value.id || ''" />
		</div>

		<div class="top">
			<DetailImage :images="displayImages" :loading="status.waiting" @manage="openImageManage" />
			<div class="info">
				<div v-if="!isMobile" class="title-row">
					<TextEditor
						class="title"
						:value="series.value.title"
						:loading="series.value.titleRef"
						:disabled="status.waiting || !editable"
						:show-edit-icon="editable"
						@blur="updateSeriesTitle"
					/>
					<!--
						顺序：主季切换 → 收藏 → 同步 Bangumi。
						主季入口放在最左边，`.actions` 又靠右对齐，因此它出现与否都只会向左侧扩展，
						收藏与同步的右端位置不会跟着跳。
					-->
					<div class="actions">
						<!--
							主季切换：系列资料取自哪一季。候选不足两个时不给下拉，改留一句「怎么才能切」的说明。
							传的是**页面上能看到的全部季**（本系列 + 合并成员）：合并进来的第二季往往
							是另一个系列，不列进去用户就会觉得「两季都在这页上，凭什么不能选」。
						-->
						<MainSeasonSwitch
							:seasons="mainSeasonSeasons"
							:main-season-id="series.value.mainSeasonId"
							:editable="editable"
							:loading="series.value.mainSeasonIdRef"
							@change="updateMainSeason"
						/>
						<!-- 收藏只存本机，手机与只读设备同样可用，因此不受 `editable` 限制 -->
						<DetailCollect :series-id="series.value.id || ''" />
						<!-- 未配置 AI 或 Bangumi 时不展示入口：点击后必然失败，不如引导去设置页；手机与只读设备同样不开放 -->
						<BangumiSync v-if="showBangumiSync" :series-id="seriesId" @applied="handleApplied" />
					</div>
				</div>
				<DetailMetadata />
				<!-- 桌面：简介留在信息列里，紧跟在标题与元数据下面 -->
				<DetailDescription v-if="!isMobile" :profile="detailProfile" :disabled="status.waiting" />
			</div>
		</div>

		<!--
			窄屏：简介被海报挤在信息列里会变成一条窄柱，长文要读七八行才换一次。
			这里让它脱离「海报 + 信息」那一行，单独占满整行。
		-->
		<DetailDescription
			v-if="isMobile"
			class="description-block"
			:profile="detailProfile"
			:disabled="status.waiting"
		/>

		<el-collapse ref="listRef" v-loading="status.sorting" accordion class="list" v-model="activeSeasonId">
			<template v-for="season in seasons" :key="season.id">
				<DetailSeason
					:season="season"
					:active-episode-id="activeEpisodeId"
					:last-episode-id="lastEpisodeId"
					:group-title="groupTitleOf.get(season.id) ?? ''"
					@play="play($event, season, series.value)"
					@uploaded="handleUploaded"
					@replaced="handleReplaced"
					@download-placed="handleDownloadPlaced"
					@slot-filled="handleSlotFilled"
				></DetailSeason>
			</template>
		</el-collapse>

		<!--
			全部关闭：与「回到顶部」同一套悬浮按钮样式，固定在右侧留白区。
			面板是 accordion，一次只会打开一个，所以只提供关闭、不提供全部展开。

			提示用原生 `title` 而不是 `el-tooltip`：`Transition` 要求子节点是元素，
			而 `ElTooltip` 的根是 popper（内容 teleport 到 body），Vue 会报
			「Component inside <Transition> renders non-element root node」并且进出场动画失效。
			`BackToTop` 用的是同一个按钮形态，也走原生 title。

			必须留在 `.detail` 根元素内部：App 的路由滑动 `Transition` 要求页面组件是单元素根，
			把悬浮层摆在根元素外面会让整页过渡失效并持续告警。
			同时要 `Teleport` 到 body：移动端路由过渡会位移整页根元素，根元素带 `transform` 时
			会成为 `position: fixed` 后代的包含块，按钮会被钉在整页内容的底端而不是视口底部。
		-->
		<Teleport to="body">
			<Transition name="collapse-all">
				<button
					v-if="activeSeasonId"
					type="button"
					class="collapse-all"
					:class="{ 'is-leaving': leaving }"
					title="全部关闭"
					aria-label="全部关闭"
					@click="activeSeasonId = ''"
				>
					<el-icon :size="18"><Fold /></el-icon>
				</button>
			</Transition>
		</Teleport>

		<!--
			视频播放器同理：遮罩是 fixed 铺满视口的浮层，留在会被路由过渡位移的页面根里
			会被困在 transform 包含块中；且松手前它必须盖在滑动中的两个页面之上。
		-->
		<Teleport to="body">
			<VideoBox ref="videoBoxRef" @hide="activeEpisodeId = ''"></VideoBox>
		</Teleport>
	</div>
</template>

<script setup lang="ts">
import { isUndefined } from '@wang-yige/utils';
import { ElMessage } from 'element-plus';
import { Fold } from '@element-plus/icons-vue';
import type { Episode } from '@/data/episode';
import type { Season } from '@/data/season';
import type { ReplaceVideoInfo } from '@/@types/upload';
import { Series } from '@/data/series';
import { useVideoStore } from '@/stores/video';
import { WebRoute } from '~shared/web-route-config';
import router from '@/router';
import { onBeforeRouteLeave } from 'vue-router';
import VideoBox from '@/components/detail/VideoBox.vue';
import DetailCollect from '@/components/detail/DetailCollect.vue';
import MainSeasonSwitch from '@/components/detail/MainSeasonSwitch.vue';
import type { EditableProfile } from '@/data/profile';
import { createSeasonProfile, emptyProfile, profileFallbackOf } from '@/utils/seasonProfile';
import { directoryNameOfPath } from '@/utils/entryName';
import BangumiSync from '@/components/detail/BangumiSync.vue';
import { openCreateEntry } from '@/utils/createEntry';
import { useCreateEntryAction } from '@/utils/createEntryRegistry';
import DetailImageManage from '@/components/detail/DetailImageManage.vue';
import { DETAIL_PROFILE, DETAIL_SERIES_DATA, PLAYER_PLAYLIST } from '@/config/symbol';
import { createPlaylist } from '@/player/playlist';
import { orderDisplayImages, orderMergedSeasons } from '@/utils/seriesMerge';
import { mergeUnique } from '@/utils/series';
import { useEditable } from '@/utils/permission';
import { useDeviceStore } from '@/stores/device';
import { findSeasonIdOfEpisode } from '@/utils/lastWatched';
import { refreshEmitter } from '@/events/refresh';
import { openDialog } from '@/utils/dialog';
import { uploadSeriesImages, type ImageBatchProgress } from '@/utils/imageUpload';
import { usePlayerStore } from '@/stores/player';
import { useSettingsStore } from '@/stores/settings';
import { useDraggable } from 'vue-draggable-plus';
import { getStorageDatabase } from '@/storage';
import { applyIdMap } from '@/utils/idMigration';
import type { DownloadTaskView } from '@/api/download';
import { createVideoPlayData } from '@/utils/videoPlay';

definePage({
	name: 'Detail',
});

const route = useRoute(WebRoute.DETAIL);
const name = route.params.name;
route.meta.setTitle!(name);

let isUnmounted = false;
const playerStore = usePlayerStore();
const settingsStore = useSettingsStore();
/** Bangumi 同步要读写服务端片库的季集标题，手机与只读设备上连入口都不给 */
const editable = useEditable();
const showBangumiSync = computed(() => editable.value && settingsStore.syncAvailable);

/**
 * 简介挂在哪由版面决定：桌面挂在信息列里（标题与元数据下方），窄屏独立成整行。
 * 用两处 `v-if` 切换 DOM 位置而不是 CSS 位移——两种版面要的是两种结构，
 * 硬挪必然出现重叠或一大块空白。
 */
const { isMobile } = storeToRefs(useDeviceStore());
const seriesId = useRoute(WebRoute.DETAIL).params.seriesId;
/**
 * `waiting` / `sorting` 是详情页自身的在途标记；
 * `membersReady` 是「合并成员已就位」：主系列与成员是两次请求，中间那一帧只有主系列的图片，
 * 直接按已加载数据算顺序会让首图先显示主系列的第一张、成员到达后再跳成真正的一张。
 * 没有成员时视为已就位。
 */
const status = useVueStatusRef('waiting', 'sorting', 'membersReady').onWaiting();
const videoBoxRef = useTemplateRef('videoBoxRef');
const series = shallowReactive<{ value: Series }>({ value: {} as Series });
const activeSeasonId = ref<string>('');
const activeEpisodeId = ref<string>('');
/** 路由离场中：Teleport 到 body 的悬浮按钮不随整页位移，离场时淡出避免停在原地盖住新页 */
const leaving = ref(false);
/** 进入详情时从本系列存储恢复的最近观看集，播放开始后由播放器 store 的实时记录接管 */
const storedLastEpisodeId = ref<string>('');

const listRef = useTemplateRef('listRef');
/**
 * 季列表的本地镜像：series.value.seasons 是 customRef，原地调整不会触发更新，
 * 且关系数组不允许原地修改，因此拖拽在镜像上完成，成功后再通过 setSeasons() 回写。
 *
 * 使用 shallowRef 而非 ref：ref 会把领域对象包成 Proxy 并丢失私有字段类型。
 */
const seasons = shallowRef<Season[]>([]);
/**
 * 新建季抽屉里「并入现有季」的候选。
 *
 * 只给 id / 名称 / 标题：抽屉只需要下拉选项，不需要 Season 实例（拿实例会把它
 * 和面板的生命周期绑在一起，面板卸载后还要清理引用）。
 */
const seasonOptions = computed(() =>
	seasons.value.map((season) => ({
		id: season.id,
		title: season.title,
		// 判重要比目录名：标题可以随便改，目录名创建后不可改，且同一个系列下不能重复
		directoryName: directoryNameOfPath(season.path),
	})),
);

/**
 * 传给主季切换器的季列表。
 *
 * **必须是新数组**：`seasons` 是 shallowRef，`rebuildSeasons()` 用 `splice` 原地替换再
 * `triggerRef`，数组引用始终不变。直接传它，子组件里读 `props.seasons.length` 的 computed
 * 会停在首帧的空数组上（引用没变 → props 不更新 → 不重算），入口永远不出现。
 *
 * 只挑切换器要用的字段：候选判定只看简介/日期/类型/状态（标题不参与投影，
 * 系列标题与季标题互相独立），选项名才用季标题。
 */
const mainSeasonSeasons = computed(() =>
	seasons.value.map((season) => ({
		id: season.id,
		path: season.path,
		title: season.title,
		description: season.description,
		date: season.date,
		types: season.types,
		status: season.status,
	})),
);

/**
 * 悬浮工具里的「添加季」。
 *
 * 与首页「添加动画」是同一个抽屉的两种模式：这里目录固定在当前系列下，
 * 确认页多一项「独立展示 / 并入现有季」，创建后由本页重取系列。
 */
useCreateEntryAction(() =>
	editable.value
		? {
				label: '添加季',
				run: () =>
					openCreateEntry('season', {
						seriesId,
						seriesPath: series.value.path,
						seasonCount: seasons.value.length,
						seasons: seasonOptions.value,
						onCreated: handleSeasonCreated,
					}),
			}
		: null,
);
/** 拖拽前的顺序快照，仅在提交失败时用于恢复 */
let seasonSnapshot: Season[] = [];
/** 播放器 store 中最近观看集所在的季；记录属于其它系列时为空 */
const lastWatchedSeasonId = computed(() => findSeasonIdOfEpisode(seasons.value, playerStore.lastEpisodeId));
/**
 * 当前系列的最后观看集。
 *
 * 优先跟随播放器的实时记录，播放中切换集、自动连播都会立刻反映到标注上；
 * 没有实时记录时再沿用进入详情时从存储恢复的值。
 */
const lastEpisodeId = computed(() =>
	lastWatchedSeasonId.value ? playerStore.lastEpisodeId : storedLastEpisodeId.value,
);

/**
 * 播放中切换集时展开对应的季。
 *
 * 记录在播放器 store 的每次 `setVideo()` 时更新，详情页不需要等下次进入才重新读取存储；
 * 记录不属于本页时 `lastWatchedSeasonId` 为空串，直接忽略，避免串用上一个系列的位置。
 */
watch(lastWatchedSeasonId, (seasonId) => {
	if (seasonId) {
		activeSeasonId.value = seasonId;
	}
});

/**
 * 被合并系列的分组，顺序与主系列记录的 `mergedIds` 一致。
 *
 * 合并只是展示层聚合：季仍然归属各自的系列，编辑标题、播放路径、集排序都按原系列走。
 */
const memberGroups = shallowRef<MemberGroup[]>([]);

/** 一个被合并系列在详情页上的可见内容 */
interface MemberGroup {
	id: string;
	title: string;
	seasons: Season[];
	/** 成员系列自己的图片，与主系列的一起展示；存的是绝对路径，可以直接拼接 */
	images: string[];
	/** 成员系列实例：排序成功后把子序写回它自己的季/图片数组，脱离后打开它的详情页也是新顺序 */
	instance: Series;
}

/**
 * 详情页展示的图片：默认主系列在前、被合并系列按合并顺序追加，
 * 再应用主系列记录的 `mergedImageOrder`（跨系列排序结果）。
 *
 * `images` 对外是绝对路径（服务端按各自系列目录拼好），跨系列拼接不需要换基准目录；
 * 路径本身就是唯一键，同一张图被两个目录收录时只保留第一次出现。
 * 这里不动数据，脱离合并后成员图片自然消失。
 *
 * **成员数据未就位时不能按已加载的部分算**：`series` 先到、成员是另一次请求，
 * 中间那一帧只有主系列图片，算出来的首图是主系列自己的第一张；成员到达后再纠正，
 * 首图会当着眼睛跳一次。因此这段时间直接用主系列记录的显式顺序占位（它本身就是完整
 * 顺序，保存时由服务端返回），没有显式顺序时主系列首图仍然是整组首图，同样不会跳。
 */
const displayImages = computed(() =>
	orderDisplayImages(
		[...(series.value.images ?? [])],
		memberGroups.value.flatMap((group) => group.images),
		series.value.mergedImageOrder ?? [],
		!status.membersReady && (series.value.mergedIds ?? []).length > 0,
	),
);

/** 成员季的来源系列标题；主系列自己的季不标注，避免每一项都顶一个多余的标签 */
const groupTitleOf = computed(() => {
	const map = new Map<string, string>();
	for (const group of memberGroups.value) {
		for (const season of group.seasons) {
			map.set(season.id, group.title);
		}
	}
	return map;
});

watch(
	() => series.value.seasons,
	() => rebuildSeasons(),
	{ immediate: true },
);

/** 主系列自己的季在前，成员系列按合并顺序依次追加，最后应用合并组的显式顺序 */
function rebuildSeasons() {
	const list = orderMergedSeasons(
		[...(series.value.seasons ?? [])],
		memberGroups.value.flatMap((group) => group.seasons),
		series.value.mergedSeasonOrder ?? [],
	);
	// 原地替换保持数组引用不变，避免拖拽实例持有过期数组
	seasons.value.splice(0, seasons.value.length, ...list);
	triggerRef(seasons);
}

/**
 * 拉取被合并系列的季与图片。
 *
 * 只对存在的成员生效：数据层的规范化会在下次扫描清理悬空 id，
 * 这里遇到请求失败就跳过，不让一条失效引用把整页拖垮。
 */
async function loadMembers(current: Series) {
	const ids = [...(current.mergedIds ?? [])];
	// 没有成员时立刻算已完成：否则图片区会一直等在「成员就位」上
	if (ids.length === 0) {
		status.onMembersReady();
	} else {
		status.offMembersReady();
	}
	const groups = await Promise.all(
		ids.map(async (id) => {
			try {
				const member = await useVideoStore().getSeriesDetail(id);
				return {
					id,
					title: member.title,
					seasons: [...member.seasons],
					images: [...member.images],
					instance: member,
				};
			} catch (error) {
				console.warn('[merge] 成员季加载失败', id, error);
				return null;
			}
		}),
	);
	memberGroups.value = groups.filter((group): group is MemberGroup => !!group);
	// 失败也要置为就位：否则图片会一直停在占位顺序上，看不到成员的真实图片
	status.onMembersReady();
	rebuildSeasons();
}

/**
 * 重取合并成员系列的缓存。
 *
 * 同步、换源与上传都会改动成员系列的数据，而 `loadMembers()` 用 `getSeriesDetail(memberId)`
 * 读缓存：成员不重拉的话，成员季会停在改动前——换源表现为「文件名与集数没变」，
 * 上传新集表现为「少显示一集」。单个成员失败不阻断：主系列已经刷新，
 * `loadMembers()` 里单个成员读不到也会跳过，不该让整页刷新失败。
 */
async function refreshMergedMembers(current: Series) {
	await Promise.all(
		(current.mergedIds ?? []).map((id) =>
			useVideoStore()
				.refreshSeries(id)
				.catch(() => null),
		),
	);
}

// el-collapse 的模板 ref 是组件实例，拖拽需要挂到它的根元素上
useDraggable(
	computed(() => listRef.value?.$el as HTMLElement | undefined),
	seasons,
	{
		animation: 180,
		handle: '.season-handle',
		ghostClass: 'season-ghost',
		// 默认 clone 会 JSON 深拷贝被拖拽项，而 Season 实例含 Ref 等循环引用会直接抛错，
		// 拖拽只需要原对象引用，这里原样返回
		clone: (season) => season,
		onStart() {
			seasonSnapshot = [...seasons.value];
		},
		onEnd(event) {
			// 拖拽库原地调整数组，shallowRef 不会自动追踪，这里显式触发重渲染
			triggerRef(seasons);
			void commitSeasonSort(event.oldIndex, event.newIndex);
		},
	},
);

/**
 * 提交季排序。
 *
 * 两种语义按是否合并分流：
 * - 单系列：服务端按「移动到第 N 位」把区间内其它季 ±1 平移，因此只提交被拖动的那一季；
 * - 合并组：季跨多个系列，位置号无法表达跨系列落点，提交**完整顺序**，
 *   服务端把各系列自己的 `sort` 重编为该顺序中的子序，脱离后顺序与合并时一致。
 */
async function commitSeasonSort(oldIndex?: number, newIndex?: number) {
	if (status.sorting || isUndefined(oldIndex) || isUndefined(newIndex) || oldIndex === newIndex) {
		return;
	}
	const moved = seasons.value[newIndex];
	if (!moved) {
		return;
	}
	status.onSorting();
	try {
		if (memberGroups.value.length) {
			const success = await series.value.updateMergedSeasonOrder(seasons.value.map((season) => season.id));
			if (!success) {
				restoreSeasonSnapshot();
				return;
			}
			syncGroupSeasons();
			return;
		}
		const success = await moved.updateSort(newIndex + 1);
		if (!success) {
			// updateSort 已回滚自身 sort，这里把本地顺序恢复成拖拽前的状态
			restoreSeasonSnapshot();
			return;
		}
		// 其余季的 sort 已被服务端平移，本地同步镜像避免字段与显示顺序长期不一致
		seasons.value.forEach((season, index) => season.syncSort(index + 1));
		series.value.setSeasons([...seasons.value]);
	} finally {
		status.offSorting();
	}
}

function restoreSeasonSnapshot() {
	seasons.value.splice(0, seasons.value.length, ...seasonSnapshot);
	triggerRef(seasons);
}

/**
 * 把合并组的最终顺序拆回各系列。
 *
 * 服务端已按子序重写了每个系列的 `sort`，本地只做对齐：季按子序 `syncSort()` 并
 * 通过 `setSeasons()` 更新各自的季数组（脱离合并后打开成员的详情页也是新顺序），
 * 图片同理。不做这一步会出现「拖完顺序正确、刷新后成员仍按旧顺序」的不一致。
 */
function syncGroupSeasons() {
	const ownerOf = new Map<Season, MemberGroup>();
	for (const group of memberGroups.value) {
		for (const season of group.seasons) {
			ownerOf.set(season, group);
		}
	}
	const counters = new Map<MemberGroup, number>();
	const own: Season[] = [];
	for (const season of seasons.value) {
		const group = ownerOf.get(season);
		if (!group) {
			own.push(season);
			season.syncSort(own.length);
			continue;
		}
		const next = (counters.get(group) ?? 0) + 1;
		counters.set(group, next);
		season.syncSort(next);
	}
	for (const group of memberGroups.value) {
		const sub = seasons.value.filter((season) => ownerOf.get(season) === group);
		group.seasons = sub;
		group.instance.setSeasons(sub);
	}
	series.value.setSeasons(own);
}

/**
 * 打开图片排序面板。
 *
 * 面板只负责拖拽与“保存”，真正的写入通过 `commit` 回调走数据层，
 * 因此合并组与非合并组共用同一个面板，区别只在提交方法。
 */
async function openImageManage() {
	if (status.waiting || status.sorting) {
		return;
	}
	try {
		await openDialog<string[]>({
			component: DetailImageManage,
			title: '管理图片',
			dialogProps: { width: '720px' },
			componentProps: {
				images: [...displayImages.value],
				merged: memberGroups.value.length > 0,
				commit: commitImageOrder,
				upload: uploadImages,
			},
		});
	} catch {
		// 取消/关闭是正常路径，写入失败由 API 拦截器统一提示
	}
}

/**
 * 上传图片到本系列。
 *
 * 上传目标是**主系列**的 `.img`：合并组的图片顺序本来就是「主系列 + 成员」的并集，
 * 新图落在主系列即可，保存顺序时由统一图序接口分回各系列。
 *
 * 服务端已经写进图集，这里只需把本地图集对齐（不发请求）：面板要把新图挂进本地顺序，
 * 首页与详情页的封面也才跟着变。
 */
async function uploadImages(files: File[], onProgress: (progress: ImageBatchProgress) => void) {
	const result = await uploadSeriesImages(seriesId, series.value.path, files, onProgress);
	if (result.images.length) {
		series.value.syncImages(mergeUnique(series.value.images, result.images));
		refreshEmitter.emit('series', await Series.getAllSeries());
	}
	return result;
}

/**
 * 写入图片顺序：合并组记录跨系列顺序，单系列直接覆盖自己的图片顺序。
 *
 * 成功后广播一次全量快照：首页卡片的封面与叠层是列表加载时算的一次结果，
 * 只改缓存里的系列对象不足以保证首页拿到新图（首页被 keep-alive 缓存，且开发态
 * 模块热替换会让两边的实例各自持有自己的缓存）。合并、脱离走的是同一条广播管线。
 *
 * @returns 请求是否成功；失败时数据层已回滚，面板会保留在打开状态
 */
async function commitImageOrder(images: string[]) {
	let success: boolean;
	if (memberGroups.value.length) {
		success = await series.value.updateMergedImageOrder(images);
		if (success) {
			syncGroupImages();
		}
	} else {
		success = await series.value.updateImages(images);
	}
	if (success) {
		refreshEmitter.emit('series', await Series.getAllSeries());
	}
	return success;
}

/** 把合并组的图片顺序拆回各系列，规则与 `syncGroupSeasons()` 一致 */
function syncGroupImages() {
	const ordered = series.value.mergedImageOrder;
	const ownPaths = new Set(series.value.images);
	series.value.syncImages(ordered.filter((image) => ownPaths.has(image)));
	for (const group of memberGroups.value) {
		const paths = new Set(group.images);
		const sub = ordered.filter((image) => paths.has(image));
		group.images = sub;
		group.instance.syncImages(sub);
	}
}

/** 当前主季实例；指针为空或悬空（季目录被删）时为 undefined */
const mainSeasonOf = computed(() => {
	const mainSeasonId = series.value.mainSeasonId;
	if (!mainSeasonId) {
		return void 0;
	}
	// 搜索范围是**页面上能看到的季**：指针可以指向合并成员系列的季，
	// 只搜 `series.value.seasons` 会把它当成悬空，资料区于是退回系列自身字段——
	// 页头显示第二季的日期，点开「上线时间」改的却是系列源数据。
	return seasons.value.find((season) => season.id === mainSeasonId);
});

/**
 * 详情页资料区（标题以外的元数据与简介）的读写表面。
 *
 * 有主季 → 读写主季；没有主季 → 读写系列自身字段（老数据与还没绑条目的系列，
 * 编辑就是改源数据）。两条路径互斥，由 `mainSeasonId` 决定，组件只认 `EditableProfile`。
 */
const detailProfile = computed<EditableProfile>(() => {
	// 首帧还没有系列数据（`series.value` 是空对象）：给控件空实现。
	// 直接返回空对象会让 `DetailTypes` 读 `types.length` 抛错，整页渲染中断。
	if (!series.value.id) {
		return emptyProfile();
	}
	const mainSeason = mainSeasonOf.value;
	if (!mainSeason) {
		return series.value;
	}
	// 季为空时回落系列：与首页卡片的回落链一致，避免「列表有日期、详情空白」
	return createSeasonProfile(mainSeason, profileFallbackOf(series.value));
});

// 同步入口要真正的 `Series`（seriesId、季列表、图集），资料控件只要 `EditableProfile`，两者分开 provide
provide(
	DETAIL_SERIES_DATA,
	computed(() => series.value),
);
provide(DETAIL_PROFILE, detailProfile);

/** 切换主季：成功后服务端返回投影后的摘要，数据层直接覆盖本地字段 */
async function updateMainSeason(seasonId: string) {
	// 数据层失败会把指针回滚，这里必须提示：否则下拉停在旧值、页头也没变，用户会以为没点到
	const applied = await series.value.updateMainSeason(seasonId);
	if (!applied) {
		ElMessage.error('切换主季失败，请稍后重试');
	}
}

/**
 * 播放器只需要扁平的播放顺序，不需要详情页的领域对象。
 *
 * 合并系列的成员季已经在 `seasons` 中拼接完成，这里直接按展示顺序摊平，
 * 播放器内选集、上一集/下一集和自动连播都读同一份列表。
 */
provide(
	PLAYER_PLAYLIST,
	computed(() => createPlaylist({ id: series.value.id || '', title: series.value.title || '' }, seasons.value)),
);

/**
 * 提交系列标题。
 *
 * 允许清空：服务端会还原为默认标题（系列目录名），数据层用返回值同步本地值，
 * 因此这里既不做非空校验，也不需要额外提示。
 *
 * 标题与季标题互相独立：写完不需要、也不应该把值同步给主季。
 */
async function updateSeriesTitle(value: string) {
	await series.value.updateTitle(value);
}

/**
 * 新建季成功后重新装配当前系列。
 *
 * 新季是服务端扫描出来的，缓存里的 `series` 还没有它；整页重取一次比手工往
 * `seasons` 里塞一个 season 更稳（季的 id、`asEntry`、图集都来自扫描结果）。
 * 失败不提示：列表里的旧数据仍然是可用的，用户点一次刷新即可。
 */
async function handleSeasonCreated() {
	const next = await useVideoStore()
		.getSeriesDetail(seriesId)
		.catch(() => null);
	if (next) {
		series.value = next;
	}
}

/**
 * Bangumi 同步写入后会重新扫描并装配整个系列。
 *
 * 这里整体替换详情数据而不是逐字段打补丁：标题、排序、季与集都可能变化，
 * 新实例已经带完整的关系树，直接替换最不容易和缓存中的旧对象混淆。
 *
 * 主系列刷新只覆盖它自己的季与集：合并进来的成员各自是独立数据，`getSeriesDetail()`
 * 优先读缓存，不主动刷新成员，页面上这些季的标题与顺序会一直停在同步前，
 * 必须整页重载才更新。成员刷新失败不阻断主系列：悬空引用会被下次扫描清理。
 */
/**
 * 上传完成后重取系列。
 *
 * 新集是扫描出来的，本地数组不会自己长；这里不复用 `handleApplied`（它接收一个
 * 已经是新数据的 `Series`），因为上传只返回 `episodeId`。
 */
async function handleUploaded() {
	await reloadSeriesAfterUpload();
	ElMessage.success('视频已上传，已加入这一季');
}

/**
 * 重取系列与季成员。
 *
 * 提示语由调用方给：上传、换源、下载入库的措辞不同，放在这里会出现两句话。
 */
async function reloadSeriesAfterUpload() {
	// 必须**重取**而不是读缓存：新集是扫描出来的，缓存里不会自己长出来。
	// 失败时退回缓存版本，界面至少还是可用的（与「新建季」同样的降级思路）。
	const info = await useVideoStore()
		.refreshSeries(seriesId)
		.catch(() => useVideoStore().getSeriesDetail(seriesId));
	// 新集也可能落在合并成员的季里：成员缓存不重取，`loadMembers()` 拿到的还是旧集列表
	await refreshMergedMembers(info);
	series.value = info;
	await loadMembers(info);
}

/** 空集占位被填上文件（上传）：新集要靠重取，占位由服务端消掉 */
async function handleSlotFilled() {
	await reloadSeriesAfterUpload();
	ElMessage.success('已补上这一集');
}

/**
 * 全局刷新完成。
 *
 * `refreshSeries()` 先删掉系列/季/集的缓存再重拉，页面手里那个实例不会跟着变，
 * 不重取的话刚扫描出来的集永远不出现（表现为「点了刷新没反应」）。
 *
 * 合并进来的成员系列各自是独立目录、独立数据：服务端刷新主系列只扫主系列自己的
 * 目录，成员必须逐个再刷一次，否则这些季的标题、集数与顺序都停在刷新前。
 */
async function handleRefreshed(event: { seriesId: string }) {
	if (event.seriesId !== seriesId || isUnmounted) {
		return;
	}
	const info = await useVideoStore()
		.getSeriesDetail(seriesId)
		.catch(() => null);
	if (!info) {
		return;
	}
	await refreshMergedMembers(info);
	series.value = info;
	await loadMembers(info);
}

refreshEmitter.on('refreshed', handleRefreshed);

/**
 * 换源成功。
 *
 * 新文件的文件名变了，集 id 就跟着变——本地库里的播放进度/收藏还挂在旧 id 上，
 * 因此必须**立刻**应用服务端带回的增量映射，否则这一集播完写的还是旧 id。
 * 其它设备下次启动时由 `applyPendingIdMap()` 追平同一个 `generatedAt`。
 */
async function handleReplaced(info: ReplaceVideoInfo) {
	try {
		const database = await getStorageDatabase();
		await applyIdMap(database, info.idMapPatch);
	} catch {
		// 映射失败只影响旧记录能否点开，不能让已经成功的换源变成「操作失败」
	}
	// 正在播的是被替换的那一集：旧文件已经不在原位，播下去只能读到旧缓存
	if (activeEpisodeId.value === info.oldEpisodeId) {
		void videoBoxRef.value?.close();
	}
	// 映射刚落库，重新读一次「最后观看」：被换的正好是那一集时，高亮要跟着新 id 走
	const lastEpisodeIdValue = await playerStore.getLastEpisodeId();
	if (lastEpisodeIdValue) {
		storedLastEpisodeId.value = lastEpisodeIdValue;
	}
	// 必须走 refresh：`getSeriesDetail()` 命中缓存时直接返回**换源前**的 Series 对象，
	// 季/集的 id 还是旧的，页面上看不出任何变化（表现为「换完没刷新」）。
	// refreshSeries 会清掉系列/季/集的缓存再重新拉，成员随后单独取。
	const next = await useVideoStore()
		.refreshSeries(seriesId)
		.catch(() => null);
	if (!next) {
		// 数据已经写进库，只是这一页没法立刻重取：说清楚，别让用户以为换源失败
		ElMessage.warning('片源已更换，但页面数据刷新失败，请手动刷新');
		return;
	}
	series.value = next;
	// 换源可能落在合并成员的季上：主系列刷新不清成员自己的缓存，
	// 不重取成员的话那一季仍是旧文件名与旧集数（同样是「换完没刷新」）
	await refreshMergedMembers(next);
	await loadMembers(next);
	ElMessage.success(
		info.trashed ? '片源已更换，旧文件已移入回收目录' : '片源已更换（旧文件移动失败，已保留在原目录）',
	);
}

/**
 * 下载任务入库。
 *
 * 换源时服务端带回 `idMapPatch`，应用方式与上传换源一致：立刻写库，否则这一集播完
 * 写的还是旧 id。新增集没有映射，只要重取系列——新集是扫描出来的，本地数组不会自己长。
 */
async function handleDownloadPlaced(task: DownloadTaskView) {
	const patch = task.idMapPatch;
	if (patch) {
		try {
			const database = await getStorageDatabase();
			await applyIdMap(database, {
				generatedAt: patch.generatedAt,
				series: {},
				seasons: {},
				episodes: patch.episodes,
			});
		} catch {
			// 映射失败只影响旧记录能否点开，不能让已经成功的入库变成「操作失败」
		}
		// 正在播的就是被换掉的那一集：旧文件已不在原位，播下去只能读到旧缓存
		if (activeEpisodeId.value && patch.episodes[activeEpisodeId.value]) {
			void videoBoxRef.value?.close();
		}
		const lastEpisodeIdValue = await playerStore.getLastEpisodeId();
		if (lastEpisodeIdValue) {
			storedLastEpisodeId.value = lastEpisodeIdValue;
		}
	}
	await reloadSeriesAfterUpload();
	ElMessage.success(patch ? '新片源已入库' : '新的一集已入库');
}

async function handleApplied(next: Series) {
	series.value = next;
	await refreshMergedMembers(next);
	await loadMembers(next);
}

function play(episode: Episode, season: Season, series: Series) {
	if (episode.id && videoBoxRef.value) {
		activeEpisodeId.value = episode.id;
		videoBoxRef.value.openAndPlay(
			createVideoPlayData({
				series: { id: series.id, title: series.title },
				season: { id: season.id, title: season.title },
				episode,
			}),
		);
	}
}

onMounted(async () => {
	// 与详情请求并行：同步入口只依赖设置状态，不必等它返回再加载页面
	// 手机与只读设备不开放同步，也就不必拉设置：该接口只接受本机来源，拉了只会弹一次 403
	if (editable.value) {
		void settingsStore.ensure();
	}
	try {
		const info = await useVideoStore().getSeriesDetail(seriesId);
		series.value = info;
		await loadMembers(info);
		if (!isUnmounted) {
			playerStore.setSeriesId(series.value.id);
			// 刷新按钮按这里声明的系列扫描：详情页展示的就是这一整个系列
			useVideoStore().setRefreshTarget(series.value.id);
			// 这里不记浏览：打开详情页只是看信息，真正开始播放某一集时才由播放器写入
			const lastSeasonId = await playerStore.getLastSeasonId();
			if (lastSeasonId) {
				activeSeasonId.value = lastSeasonId;
			} else {
				// 主系列可能没有季（季都在被合并的系列里），默认展开取拼接后的第一个
				activeSeasonId.value = seasons.value[0]?.id || '';
			}
			const lastEpisodeIdValue = await playerStore.getLastEpisodeId();
			if (lastEpisodeIdValue) {
				storedLastEpisodeId.value = lastEpisodeIdValue;
			}
		}
		status.offWaiting();
	} catch (error) {
		router.replace({ name: WebRoute.INDEX, replace: true });
		playerStore.reset();
	}
});

/**
 * 播放器开着时，物理返回 / 浏览器后退只关播放器，不离开详情页。
 *
 * 手机上点开的播放器是一个盖住整页的浮层，此时按返回多数人的预期是「退出播放」，
 * 而不是直接回到首页。返回 false 会让路由取消这次导航（vue-router 会把地址恢复），
 * 播放器则照常走自己的收起动画。
 */
onBeforeRouteLeave(() => {
	if (!videoBoxRef.value?.isVisible()) {
		leaving.value = true;
		return true;
	}
	void videoBoxRef.value.close();
	return false;
});

onBeforeUnmount(() => {
	isUnmounted = true;
	refreshEmitter.off('refreshed', handleRefreshed);
	playerStore.reset();
});
</script>

<style scoped lang="scss">
@use '@/scss/mixin/device.scss' as device;
@use '@/scss/mixin/detail-shell.scss' as shell;
@use 'sass:map';
@use '@/scss/token.scss' as token;

.detail {
	@include shell.root;
}

.top {
	@include shell.top;

	.info {
		@include shell.info;
	}
}

/**
 * 标题行：标题 + 一组操作（收藏 / 同步 Bangumi / 主季）。
 *
 * 窄桌面（1080 下信息列只剩约 420px）放不下「标题 + 三个操作」：
 * 不做换行时标题会被压成 98px 宽、折七八行，而操作里最宽的主季下拉还占 136px。
 * 因此给标题一个 240px 的下限，空间不够时**整组操作**换到下一行并靠右，
 * 标题独占一行。`.actions` 必须是独立一层容器，否则换行会把三个操作拆到两行。
 *
 * 240px 不是拍出来的：它刚好容下「葬送的芙莉莲」这类 6 字标题一行，
 * 并且在 800px 视口（桌面布局的下限）里仍小于信息列宽度，不会把操作挤出边界。
 */
.title-row {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 10px;
}

.actions {
	// 与标题同排时靠右；换行到第二行时同样靠右，读起来仍是「标题 + 它的操作」
	margin-left: auto;
	display: flex;
	// 三个操作本身也可能放不下一行（800px 视口下信息列只有 316px）：
	// 允许在组内换行，否则第 2 季/OVA 这种较长的季标题会把组推出去造成横向滚动
	flex-wrap: wrap;
	justify-content: flex-end;
	align-items: center;
	gap: 10px;
}

.title {
	flex: 1;
	min-width: 240px;
	color: token.$text-color-primary;
	font-size: 1.6rem;
	/* 标题字号较大，编辑图标跟随会过大，单独收敛到正文尺寸 */
	:deep(.edit) {
		font-size: 1rem;
	}
}

/**
 * 窄屏的剧情简介：独立成块、占满整行。
 *
 * 桌面不走这条：简介仍然挂在信息列里（见模板），与标题、元数据同一条竖排。
 * 因此间距也只在窄屏块里给，这里不再留一份用不到的桌面值。
 */

.list {
	border: 0;
	// 用 gap 代替 :not(:last-child) 的 margin，拖拽重排时不会因末尾元素变化产生位移抖动
	display: flex;
	flex-direction: column;
	gap: 20px;
}

/**
 * 全部关闭。
 *
 * 复用「回到顶部」的圆形悬浮样式，保持同一套设计语言；位置固定在 header 下方的
 * 右侧留白区（详情页右侧有 180px 内边距，不会压到集卡片）。
 */
.collapse-all {
	position: fixed;
	top: calc(token.$header-height + 16px);
	right: 28px;
	z-index: 20;
	display: flex;
	align-items: center;
	justify-content: center;
	width: 42px;
	height: 42px;
	padding: 0;
	border: 0;
	border-radius: 50%;
	background-color: map.get(token.$theme, 'd-2');
	color: map.get(token.$theme, 'l-9');
	box-shadow:
		0 0 0 1px map.get(token.$theme, 'primary'),
		0 6px 16px map.get(token.$theme, 'd-3');
	cursor: pointer;
	transition:
		background-color 0.2s ease,
		box-shadow 0.2s ease,
		opacity 0.12s ease;
	&.is-leaving {
		opacity: 0;
		pointer-events: none;
	}
	&:hover {
		background-color: map.get(token.$theme, 'd-3');
	}
	&:focus-visible {
		outline: 2px solid map.get(token.$theme, 'l-8');
		outline-offset: 2px;
	}
}

.collapse-all-enter-active,
.collapse-all-leave-active {
	transition:
		opacity 0.18s ease,
		transform 0.18s ease;
}
.collapse-all-enter-from,
.collapse-all-leave-to {
	opacity: 0;
	transform: translateX(6px);
}

// 拖动占位仅降低透明度，避免与季面板自身的样式叠加
.season-ghost {
	opacity: 0.5;
}

/**
 * 窄屏。
 *
 * 桌面版右侧那笔 `$menu-width + $main-padding` 是给浮动侧边栏让位的，
 * 窄屏导航已经移到底部，这笔内边距会直接把内容挤成一条缝（375px 下只剩 15px），
 * 所以这里只保留页面自身留白。海报随之缩到 104px 与信息并排，
 * 比竖排一张 220px 大图更省纵向空间，首屏就能看到集数面板。
 */
@include device.mobile {
	.detail {
		@include shell.root-mobile;
	}

	/**
	 * 窄屏标题：独占整行，压在海报与信息卡上方。
	 *
	 * 它和 `.top` 是**兄弟**，不是 `.top` 的后代。这段规则原来写在 `.top { ... }` 里面，
	 * 编译成 `.top .mobile-title` 永远匹配不到——`margin-bottom` 一直没生效，标题底部
	 * 与海报/信息卡顶部实测间距 0（贴在一起）。同一条位置错误也让 `.top .title` 的
	 * 窄屏字号从来没命中过，标题一直按桌面 1.6rem 渲染；字号是视觉决策，这里不改，
	 * 只把间距补回来。
	 */
	.mobile-title {
		// 标题字号大，12px 仍然贴；16px 与信息卡内部 8px 的行距拉开层次
		margin-bottom: 16px;
	}

	.top {
		@include shell.top-mobile;

		.info {
			gap: 8px;
			font-size: 0.875rem;
		}
	}

	// 窄屏的简介是整行独立的块：与剧集列表保持同一段间距。
	// 整块样式只在这里出现，桌面上这个元素根本不会渲染（见模板的 v-if）
	.description-block {
		margin-bottom: 18px;
	}

	// 顶部右侧是标题区，窄屏没地方放，移到底部标签栏上方。
	// 与右下角悬浮工具（`right: 16px`）同列对齐，并在其下方留出间隔：
	// 悬浮工具栏在首页挂起时会撤回 `--filter-sheet-h`，回到顶部按钮回到移动端默认档位，
	// 位于本按钮上方而不会与它叠在同一高度。
	.collapse-all {
		top: auto;
		right: 16px;
		bottom: calc(#{token.$tabbar-height} + env(safe-area-inset-bottom, 0px) + 12px);
	}
}
</style>
