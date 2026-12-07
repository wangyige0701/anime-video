<template>
	<div class="index-list" @pointerdown="onPointerDown">
		<template v-for="segment in segments" :key="segment.key">
			<!-- 按上线时间排序时，每个月插入一条通栏分割线 -->
			<div v-if="segment.type === 'divider'" class="divider">
				<span class="label">{{ segment.label }}</span>
				<span class="line"></span>
				<span class="count">{{ segment.countText }}</span>
			</div>
			<!-- 季条目：同一部作品的每个独立季各占一张卡 -->
			<SeasonCard
				v-else-if="segment.entry.kind === 'season'"
				class="item"
				:entry="segment.entry"
				:target="targetOf(segment.entry)"
				:replace="props.replace"
				:last-viewed="isLastViewed(segment.entry)"
				collectible
				:collected="library.isCollected(segment.entry.mainSeriesId)"
				@toggle-collect="handleToggleCollect"
			/>
			<!-- 卡片抽成 SeriesCard，首页与搜索页共用同一套模板与样式 -->
			<SeriesCard
				v-else
				class="item"
				:series="segment.entry.series"
				:data-entry-id="segment.entry.key"
				:replace="props.replace"
				:members="membersOf(segment.entry.series)"
				:dragging="dragState.sourceId === segment.entry.series.id"
				:drop-target="dragTargetId === segment.entry.series.id"
				:last-viewed="isLastViewed(segment.entry)"
				collectible
				:collected="library.isCollected(segment.entry.mainSeriesId)"
				@toggle-collect="handleToggleCollect"
				@detach="handleDetach(segment.entry.series, $event)"
			/>
		</template>
	</div>

	<!-- 拖拽浮层：脱离列表的布局流，用 transform 跟随指针 -->
	<Teleport to="body">
		<div
			v-if="dragState.phase !== 'idle'"
			class="series-drag-layer"
			:class="`phase-${dragState.phase}`"
			:style="dragLayerStyle"
		>
			<div class="series-drag-card" :class="{ flipped: dragFlipped, 'has-cover': hasCover }">
				<div class="face front">
					<img v-if="hasCover" :src="dragState.imageUrl" alt="" draggable="false" />
					<span v-else>{{ dragState.title }}</span>
				</div>
				<!-- 背面沿用同一张海报：翻面是为了露出标题，不该把封面换成一张黑底卡片 -->
				<div class="face back" :style="dragCoverStyle">
					<span>{{ dragState.title }}</span>
				</div>
			</div>
		</div>
	</Teleport>
</template>

<script setup lang="ts">
import type { Series } from '@/data/series';
import { Series as SeriesModel } from '@/data/series';
import { endReachedEmitter } from '@/events/end-reached';
import { refreshEmitter } from '@/events/refresh';
import { useIndexFilterStore } from '@/stores/indexFilter';
import { useLibraryStore } from '@/stores/library';
import { buildEntryPage, type IndexEntry } from '@/utils/entries';
import { groupSeriesByMonth } from '@/utils/seriesQuery';
import { buildMergeOwnerIndex, getGroupMembers, getMergeCovers } from '@/utils/seriesMerge';
import { getSeriesCoverUrl } from '@/utils/series';
import { useCanManage } from '@/utils/permission';
import type { RouteLocationRaw } from 'vue-router';
import { WebRoute } from '~shared/web-route-config';
import SeasonCard from './SeasonCard.vue';
import { useSeriesDrag } from './useSeriesDrag';

/** 列表渲染片段：分割线或单个条目卡片 */
type ListSegment =
	| { type: 'item'; key: string; entry: IndexEntry<Series> }
	| { type: 'divider'; key: string; label: string; countText: string };

const props = withDefaults(
	defineProps<{
		pageSize?: number;
		/** 关键词，首页为空；搜索页由路由参数传入 */
		keyword?: string;
		/** 跳转详情时是否替换历史记录，搜索结果页需要开启 */
		replace?: boolean;
		/** 是否给最近一次浏览的作品打标注；只有首页开启，搜索结果是临时列表 */
		markLastViewed?: boolean;
		/**
		 * 是否跟随首页的「展示方式」。
		 *
		 * 只有首页开启：搜索结果是按系列查出来的，混入季条目会出现「同一部作品两次」，
		 * 收藏页与历史页的数据源同样是系列维度。它们即使本地存了 `season` 也按系列渲染。
		 */
		followDisplayMode?: boolean;
	}>(),
	{
		pageSize: 20,
		keyword: '',
		replace: false,
		markLastViewed: false,
		followDisplayMode: false,
	},
);

const filter = useIndexFilterStore();
const status = useVueStatusRef('loading', 'over');
/** 拖动卡片即合并系列（写操作），只读设备上不开启拖拽 */
const canManage = useCanManage();
/**
 * 最近一次浏览的系列。
 *
 * 只在首页生效：搜索结果是一次临时的查询视图，标「最近浏览」只会分散注意力。
 * 值来自 library store，详情页写入后这里立刻响应，不需要重新拉列表。
 */
const library = useLibraryStore();
const lastViewedId = computed(() => (props.markLastViewed ? library.lastViewedId : ''));
/**
 * 当前渲染的条目。
 *
 * 系列模式下每条对应一个主系列，按季模式下每条对应一个季（字段已由 `entries.ts` 回落到系列），
 * 组件不再区分两种数据形状——筛选、排序、分组、分页都读同一套字段。
 */
const datas = shallowReactive<IndexEntry<Series>[]>([]);
const page = ref(1);
/** 已生效的关键词，随 props 变化重新加载 */
const keyword = ref(props.keyword);
/** 请求版本号，用于丢弃过期响应（切换过滤条件或搜索词时可能并发） */
let requestVersion = 0;
/**
 * 最近一次加载的 Promise。
 *
 * 定位会在初次加载还没落地时被点击，此时直接翻页会让先前的请求作废、
 * 已加载数据被清空；先等这一轮结束再翻页。
 */
let pendingLoad: Promise<void> | null = null;
/** 是否已经历过首次激活；keep-alive 下首次挂载也会触发 activated */
let activatedOnce = false;

/** 当前生效的展示方式：搜索页等不跟随首页设置，恒按系列 */
const displayMode = computed(() => (props.followDisplayMode ? filter.displayMode : 'series'));

/** 该条目是否属于最近浏览的系列；历史表是系列维度，季条目按主系列匹配 */
function isLastViewed(entry: IndexEntry<Series>) {
	return !!lastViewedId.value && entry.mainSeriesId === lastViewedId.value;
}

/** 分割线计数文案：按系列时数「部」，按季时数「个条目」 */
const countUnit = computed(() => (displayMode.value === 'season' ? '个条目' : '部'));

/**
 * 渲染片段。
 *
 * 按上线时间排序时用分组结果展开成「分割线 + 该月卡片」，
 * 分组函数保证同月内部仍按名称升序，因此这里不需要再排序。
 */
const segments = computed<ListSegment[]>(() => {
	const list = [...datas];
	if (filter.sortMode !== 'date') {
		return list.map((entry) => ({ type: 'item', key: entry.key, entry }));
	}
	return groupSeriesByMonth(list).flatMap((group) => {
		const divider: ListSegment = {
			type: 'divider',
			key: `divider-${group.key || 'empty'}`,
			label: group.label,
			countText: `${group.items.length} ${countUnit.value}`,
		};
		return [divider, ...group.items.map((entry): ListSegment => ({ type: 'item', key: entry.key, entry }))];
	});
});

/**
 * 全量系列索引。
 *
 * 被合并的成员不会出现在 `datas` 里（列表查询已把它们过滤掉），
 * 但卡片背后的叠层和成员面板要能解析出它们的标题与首图，因此必须持有全量数据。
 */
const allSeries = shallowRef<SeriesModel[]>([]);
const seriesById = computed(() => new Map(allSeries.value.map((series) => [series.id, series])));
const owners = computed(() => buildMergeOwnerIndex(allSeries.value));

const {
	state: dragState,
	targetId: dragTargetId,
	begin: beginDrag,
} = useSeriesDrag({
	owners: () => owners.value,
	onMerge: handleMerge,
});

/** 拖拽浮层的几何与动效：位置用 transform，过渡交给阶段类名 */
const dragLayerStyle = computed(() => ({
	width: `${dragState.width}px`,
	height: `${dragState.height}px`,
	transform: `translate3d(${dragState.x}px, ${dragState.y}px, 0) scale(${dragState.scale})`,
	opacity: dragState.opacity,
}));

/** 源系列是否有封面；没有封面时翻面没有意义，两面都用标题占位 */
const hasCover = computed(() => !!dragState.imageUrl);

/**
 * 背面背景图。
 *
 * 翻转后看到的是背面，如果只给纯色就只剩一张黑卡片，认不出拖的是哪一部；
 * 沿用正面同一张海报、用遮罩压暗底部，标题和封面就都在。
 */
const dragCoverStyle = computed(() => (hasCover.value ? { backgroundImage: `url("${dragState.imageUrl}")` } : {}));

/**
 * 浮层是否已翻面。
 *
 * 挂载时如果直接是终态，浏览器没有起始值可插值，翻转动画不会执行；
 * 因此等浮层渲染完、下一帧再切换，才有「拿起时翻过来」的效果。
 */
const dragFlipped = ref(false);
watch(
	() => dragState.phase,
	async (phase) => {
		if (phase === 'idle') {
			dragFlipped.value = false;
			return;
		}
		if (phase !== 'drag') {
			return;
		}
		await nextTick();
		requestAnimationFrame(() => {
			dragFlipped.value = true;
		});
	},
);

/**
 * 解析某个系列的合并成员。
 *
 * 顺序取自主系列记录的 `mergedIds`，与服务端一致；悬空 id 会被跳过。
 */
function membersOf(series: Series) {
	return getGroupMembers(series, seriesById.value);
}

/**
 * 季卡片的跳转目标。
 *
 * 设计里季条目的 href 是 `/season/<seasonId>`，但季详情页还没落地（P3），
 * 现在指向所属**主系列**的详情页：至少能一眼看到这一季在整部作品里的位置。
 * 季详情页上线后，这里改成 `{ name: WebRoute.SEASON, params: { seasonId: entry.key } }`，
 * 页面其余部分都不用动。
 */
function targetOf(entry: IndexEntry<Series>): RouteLocationRaw {
	const main = seriesById.value.get(entry.mainSeriesId) ?? entry.series;
	return { name: WebRoute.DETAIL, params: { seriesId: main.id, name: main.name } };
}

/**
 * 卡片实际显示的封面图。
 *
 * 合并组取整组最终顺序的第一张（可能属于成员系列），拖拽浮层必须用同一张，
 * 否则浮层与卡片会显示两张不同的海报。
 */
function coverOf(series: Series) {
	const { cover } = getMergeCovers(series, membersOf(series));
	return cover ? getSeriesCoverUrl({ images: [cover] }) : '';
}

/**
 * 卡片上按下指针：只有落在卡片主体时才准备拖拽。
 *
 * 角标与成员面板标记了 `data-no-drag`，按下时直接放行，避免点「脱离」被当成拖拽起点。
 */
function onPointerDown(event: PointerEvent) {
	// 拖拽的唯一用途是把两个系列合并（写操作）：只读设备按下就当普通点击，
	// 否则拖到一半才在服务端吃 403，浮层还得自己收尾
	if (!canManage.value) {
		return;
	}
	const target = event.target as HTMLElement | null;
	// 季卡片整体标了 `data-no-drag`：季不是合并单位，在它上面按下不该起拖拽
	if (!target || target.closest('[data-no-drag]')) {
		return;
	}
	const card = target.closest<HTMLElement>('[data-series-id]');
	const id = card?.dataset.seriesId;
	if (!card || !id) {
		return;
	}
	const series = seriesById.value.get(id) ?? datas.find((entry) => entry.series.id === id)?.series;
	if (!series) {
		return;
	}
	beginDrag(event, card, { id, title: series.title, imageUrl: coverOf(series) });
}

/**
 * 把 `sourceId` 并入 `targetId`。
 *
 * 成功后广播全量列表：成员从列表消失、主卡片长出叠层，两者的位置都会变，
 * 局部打补丁不如复用同一条刷新管线。
 *
 * 失败提示由 `api.ts` 拦截器统一给出（服务端 `ApiError` 的原因在纯文本响应体里），
 * 这里不重复弹 `ElMessage`，只把失败结果交给拖拽层决定浮层收尾。
 */
async function handleMerge(sourceId: string, targetId: string) {
	const main = seriesById.value.get(targetId);
	if (!main) {
		return false;
	}
	try {
		await main.mergeMember(sourceId);
		refreshEmitter.emit('series', await SeriesModel.getAllSeries());
		ElMessage.success(`已合并到「${main.title}」`);
		return true;
	} catch {
		return false;
	}
}

/** 让成员脱离当前系列的合并组；成员卡片会重新出现在列表里 */
async function handleDetach(series: Series, memberId: string) {
	try {
		await series.detachMember(memberId);
		refreshEmitter.emit('series', await SeriesModel.getAllSeries());
		ElMessage.success('已脱离合并');
	} catch {
		// 失败提示同 handleMerge，由拦截器统一给出
	}
}

/**
 * 卡片上的收藏按钮。
 *
 * 收藏只存本机，写盘是后台任务，这里先按当前状态给出提示；
 * 列表本身不因为收藏而变化（卡片还在原位，只是星标换成实心）。
 */
function handleToggleCollect(seriesId: string) {
	const collected = library.isCollected(seriesId);
	void library.toggleCollect(seriesId);
	ElMessage.success(collected ? '已取消收藏' : '已加入收藏');
}

// 搜索页的关键词来自路由参数，变化后从第一页重新加载
watch(
	() => props.keyword,
	(value) => {
		keyword.value = value;
		void reload();
	},
	{ flush: 'post' },
);

// 过滤或排序条件变化后从第一页重新加载
watch(
	() => filter.signature,
	() => {
		void reload();
	},
);

// 切换展示方式同样从第一页重新加载：条目集合整份变了，旧页码没有意义。
// 搜索页不跟随展示方式，条件变化时也不需要重载
watch(displayMode, () => {
	void reload();
});

/**
 * 触底后翻下一页。
 *
 * 用具名函数而不是内联箭头函数：`endReachedEmitter` 是模块级单例，
 * 搜索页每次进入都会新建一个 `IndexList`，匿名函数无法解绑，
 * 退出后监听会一直累积并继续持有已卸载组件的状态（每滚一次就多翻一页）。
 */
function onEndReached(event: { direction: string }) {
	if (status.over || status.loading) {
		return;
	}
	if (event.direction !== 'bottom') {
		return;
	}
	page.value++;
	void load(false);
}

/**
 * 按当前条件算出「已加载页数内」的条目。
 *
 * 展示方式也在条件里：切到按季时条目集合整份换掉，不能只换渲染方式，
 * 否则分页会停在按系列时的位置。
 */
function computePage(all: Series[]) {
	return buildEntryPage(all, displayMode.value, keyword.value, filter.query, page.value, props.pageSize);
}

/**
 * 全量刷新后重新计算已加载页数内的数据。
 *
 * 刷新事件给出的是完整未过滤列表，必须按当前条件重新过滤排序后再截取，
 * 否则会把不符合过滤条件的系列塞回列表。
 */
function onSeriesRefreshed(series: SeriesModel[]) {
	// 全量数据是叠层与成员面板的唯一来源，先更新它再重算列表
	allSeries.value = series;
	// 被合并的系列在这里同样要剔除（按系列模式），否则刚合并完的成员会立即被刷新事件重新塞回列表
	const { items, total } = computePage(series);
	datas.splice(0, datas.length, ...items);
	// 刷新后可能出现新的可加载数据，解除「已加载完」标记
	if (items.length < total) {
		status.offOver();
	}
}

endReachedEmitter.on('endReached', onEndReached);
refreshEmitter.on('series', onSeriesRefreshed);

onScopeDispose(() => {
	endReachedEmitter.off('endReached', onEndReached);
	refreshEmitter.off('series', onSeriesRefreshed);
});

/**
 * 重新激活（含浏览器历史返回）时用缓存重算列表。
 *
 * 详情页改的上线时间、类型、状态都写在同一个缓存的 `Series` 实例上，但列表的顺序、
 * 过滤结果与分页是加载时算一次的结果；首页被 keep-alive 缓存，重新激活不会重跑
 * `onMounted`，于是卡片分组与时间轴停在改动前的状态。
 *
 * 这里借用刷新管线而不是就地改本地状态：时间轴刻度也订阅同一个事件，
 * 一份快照同时喂给列表与轴，两者不会出现「列表变了、轴还是旧的」。
 */
onActivated(() => {
	// keep-alive 首次挂载也会触发 activated，那次由 load() 负责，不要重复请求
	if (!activatedOnce) {
		activatedOnce = true;
		return;
	}
	void syncFromCache();
});

/** 从数据层缓存取快照并广播；不发网络请求 */
async function syncFromCache() {
	refreshEmitter.emit('series', await SeriesModel.getAllSeries());
}

/** 重置页码并从第一页重新加载 */
async function reload() {
	page.value = 1;
	await load(true);
}

/**
 * 加载指定页。
 *
 * @param reset 是否清空已加载数据（过滤条件变化时使用）
 */
async function load(reset: boolean) {
	const version = ++requestVersion;
	pendingLoad = (async () => {
		status.onLoading();
		try {
			await filter.initialize();
			// 条目要全量数据才能算：被合并的成员在按季视图里还要出独立季，不能先让接口剔掉
			const all = await SeriesModel.getAllSeries();
			if (version !== requestVersion) {
				return;
			}
			const { items, total } = computePage(all);
			if (reset) {
				datas.length = 0;
			}
			if (items.length) {
				// 已加载页数变了，整份替换而不是追加：`buildEntryPage` 返回的是前 N 页的集合
				datas.splice(0, datas.length, ...items);
			}
			if (items.length < total) {
				status.offOver();
			} else {
				status.onOver();
			}
			// 列表只含当前页，合并成员的标题与首图要从全量缓存里取
			allSeries.value = all;
		} catch (error) {}
		if (version === requestVersion) {
			status.offLoading();
		}
	})();
	await pendingLoad;
}

onBeforeMount(() => {
	void load(true);
});

/**
 * 滚动定位到某个系列。
 *
 * 列表是按页追加的，目标大概率不在当前已加载的最后一页里：先一页页补到它出现，
 * 再滚到卡片中间。切换过滤条件后目标可能被排除，此时返回 `false`，
 * 由调用方决定怎么提示——列表自己不知道「定位」这个动作的上下文。
 *
 * 全程避让用户操作：翻页期间或滚动途中用户一动手（滚轮、触摸、按键、点击），
 * 立刻结束本次定位，不再继续拉数据、也不再把滚动位置抢回来。
 */
async function locateSeries(seriesId: string): Promise<boolean> {
	if (pendingLoad) {
		await pendingLoad;
	}
	// 按季视图里同一部作品可能有多张季卡（主系列与成员季都在），定位到第一张即可；
	// 三种匹配条件覆盖「系列条目本身」「成员季」与「主系列的季卡」
	const matches = (entry: IndexEntry<Series>) =>
		entry.key === seriesId || entry.seriesId === seriesId || entry.mainSeriesId === seriesId;
	const watcher = watchScrollTakeover();
	try {
		// 一页 40 条，30 页足够覆盖任何本地媒体库；上限只是防呆，避免接口异常时死循环
		let guard = 0;
		while (!status.over && !datas.some(matches) && guard < 30) {
			if (watcher.takenOver) {
				return true;
			}
			page.value++;
			await load(false);
			guard++;
		}
		if (watcher.takenOver) {
			return true;
		}
		await nextTick();
		const target = datas.find(matches);
		if (!target) {
			return false;
		}
		// 两种卡片都带 `data-entry-id`，按它找 DOM，不用区分类型
		const card = document.querySelector<HTMLElement>(`[data-entry-id="${target.key}"]`);
		if (!card) {
			return false;
		}
		const scroller = card.closest<HTMLElement>('.el-scrollbar__wrap') ?? document.scrollingElement;
		if (scroller instanceof HTMLElement) {
			scrollIntoCenter(scroller, card, watcher, () => {
				watcher.dispose();
			});
		} else {
			card.scrollIntoView({ behavior: 'smooth', block: 'center' });
			watcher.dispose();
		}
		return true;
	} catch {
		watcher.dispose();
		return false;
	}
}

/**
 * 监听「用户接管滚动」。
 *
 * 只认会改变滚动位置的输入：滚轮、触摸、方向键 / 翻页键、点击滚动条。
 * 用捕获阶段挂在 window 上——指针可能落在卡片、遮罩或滚动条上，冒泡阶段的监听会漏。
 */
function watchScrollTakeover() {
	let takenOver = false;
	const types = ['wheel', 'touchstart', 'touchmove', 'pointerdown', 'keydown'] as const;
	const handler = () => {
		takenOver = true;
	};
	for (const type of types) {
		window.addEventListener(type, handler, { capture: true, passive: true });
	}
	return {
		get takenOver() {
			return takenOver;
		},
		dispose() {
			for (const type of types) {
				window.removeEventListener(type, handler, true);
			}
		},
	};
}

/**
 * 把目标卡片滚到视口中间。
 *
 * 用 rAF 自己插值，而不是 `scrollTo({ behavior: 'smooth' })`：后者一旦启动，
 * 用户中途滚动时无法可靠地取消，会和用户抢滚动条。自己逐帧写 `scrollTop`
 * 就能在任意一帧停下——把控制权还给用户。
 */
function scrollIntoCenter(
	scroller: HTMLElement,
	card: HTMLElement,
	watcher: ReturnType<typeof watchScrollTakeover>,
	done: () => void,
) {
	const offset = card.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
	const target = scroller.scrollTop + offset - (scroller.clientHeight - card.offsetHeight) / 2;
	const max = scroller.scrollHeight - scroller.clientHeight;
	const top = Math.max(0, Math.min(target, max));
	const start = scroller.scrollTop;
	const distance = top - start;
	if (Math.abs(distance) < 1) {
		done();
		return;
	}
	// 距离越远时间越长，但都控制在 700ms 内：定位是辅助动作，不该让人等
	const duration = Math.min(700, Math.max(240, Math.abs(distance) * 0.35));
	const begin = performance.now();
	const step = (now: number) => {
		if (watcher.takenOver) {
			done();
			return;
		}
		const progress = Math.min(1, (now - begin) / duration);
		// easeOutCubic：起步快、收尾稳，长距离滚动不会显得拖沓
		scroller.scrollTop = start + distance * (1 - (1 - progress) ** 3);
		if (progress < 1) {
			requestAnimationFrame(step);
			return;
		}
		done();
	};
	requestAnimationFrame(step);
}

/**
 * 暴露给首页的定位能力。
 *
 * 只有首页需要「上次浏览」的定位提示，但它必须走列表自己的分页与过滤管线，
 * 由列表对外提供入口，比让首页去猜分页状态更可靠。
 */
defineExpose({ locateSeries });
</script>

<style scoped lang="scss">
@use 'sass:map';
@use '@/scss/mixin/series-grid.scss' as series-grid;
@use '@/scss/token.scss' as token;

.index-list {
	// 列数与间距与收藏、历史两页共用同一套（mixin 里维护）
	@include series-grid.grid;
}

// 时间分割线占满整行，不参与栅格分栏
.divider {
	grid-column: 1 / -1;
	display: flex;
	flex-direction: row;
	flex-wrap: nowrap;
	align-items: center;
	gap: 12px;
	padding: 4px 2px;
	.label {
		font-size: 0.8125rem;
		line-height: 1;
		// 分割线是分组提示，但要保证在深色背景上能直接读到，取主色偏亮的中间梯度
		color: map.get(token.$theme, 'l-6');
	}
	.line {
		flex: 1;
		height: 1px;
		// 之前用 d-3 比背景更暗，几乎融进背景；改用亮于背景的主题梯度，细线也能看清
		background-color: map.get(token.$theme, 'l-5');
	}
	.count {
		font-size: 0.6875rem;
		line-height: 1;
		color: map.get(token.$theme, 'l-5');
	}
}

// 拖拽浮层：固定在视口上，用 transform 跟随指针，因此不会参与列表布局
.series-drag-layer {
	position: fixed;
	top: 0;
	left: 0;
	z-index: 2600;
	pointer-events: none;
	perspective: 900px;
	will-change: transform, opacity;

	// 拖拽阶段逐帧写入位置，不能有过渡；飞入/飞回才需要缓动
	&.phase-drop,
	&.phase-return {
		transition:
			transform 0.26s cubic-bezier(0.2, 0.8, 0.2, 1),
			opacity 0.26s ease;
	}
}

.series-drag-card {
	position: relative;
	width: 100%;
	height: 100%;
	transform-style: preserve-3d;
	// 拿起时翻面：正面是海报，背面是标题，翻过去更容易辨认正在拖哪一部
	transition: transform 0.34s cubic-bezier(0.2, 0.8, 0.2, 1);
	&.flipped {
		transform: rotateY(180deg);
	}
}

.face {
	position: absolute;
	inset: 0;
	overflow: hidden;
	border-radius: 10px;
	backface-visibility: hidden;
	box-shadow: 0 18px 40px rgb(0 0 0 / 55%);
	// 没有封面时两面都要有底色，否则浮层会变成一块透明玻璃
	background: linear-gradient(135deg, map.get(token.$theme, 'd-8'), map.get(token.$theme, 'd-9'));
}

// 无封面时的标题占位：居中显示，与背面底部的标题区分开
.front {
	display: flex;
	align-items: center;
	justify-content: center;
	padding: 12px;
	text-align: center;
	word-break: break-all;
	color: token.$text-color-primary;
	font-size: 0.875rem;
	line-height: 1.4;
}

.front img {
	width: 100%;
	height: 100%;
	object-fit: cover;
}

.back {
	transform: rotateY(180deg);
	display: flex;
	align-items: flex-end;
	justify-content: center;
	padding: 12px;
	text-align: center;
	word-break: break-all;
	background-size: cover;
	background-position: center;
	border: 1px solid map.get(token.$theme, 'd-6');
	color: token.$text-color-primary;
	font-size: 0.875rem;
	line-height: 1.4;

	// 有封面时压暗下半部分，底部标题压在亮色海报上也读得清
	.has-cover &::before {
		content: '';
		position: absolute;
		inset: 0;
		background: linear-gradient(to top, rgb(0 0 0 / 78%), rgb(0 0 0 / 28%) 40%, rgb(0 0 0 / 6%));
	}

	span {
		position: relative;
		z-index: 1;
	}
}
</style>
