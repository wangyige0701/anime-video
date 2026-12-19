<template>
	<div class="index">
		<div class="list">
			<!-- 移动端两列网格一次渲染 6 行就够一屏多，太多卡片会同时挂载海报与图片压缩任务 -->
			<IndexList ref="listRef" :page-size="pageSize" mark-last-viewed follow-display-mode />
		</div>
		<div class="filter">
			<IndexFilterBar />
		</div>
	</div>
</template>

<script setup lang="ts">
import { WebRoute } from '~shared/web-route-config';
import { useLibraryStore } from '@/stores/library';
import { useDeviceStore } from '@/stores/device';
import { useVideoStore } from '@/stores/video';
import { onBeforeRouteLeave } from 'vue-router';
import { useEditable } from '@/utils/permission';
import { openCreateEntry } from '@/utils/createEntry';
import { useCreateEntryAction } from '@/utils/createEntryRegistry';

/**
 * 组件名必须与 `App.vue` 里 `<keep-alive :include="[WebRoute.INDEX]">` 一致。
 *
 * `<script setup>` 不做声明时用的是文件名推断出的 `index`，与 `Index` 只差大小写，
 * `include` 是严格比较，于是首页根本没被缓存：从详情页后退时列表重建、分页回到第一页，
 * 已加载的页数与滚动位置一起丢掉。
 */
defineOptions({ name: WebRoute.INDEX });

definePage({
	name: 'Index',
	meta: {
		title: '动画管理服务',
	},
});

const library = useLibraryStore();

/**
 * 悬浮工具里的「添加动画」。
 *
 * 文案刻意不叫「新建系列」：抽屉里是一排来自 Bangumi 的作品，用户是在**挑**哪一部，
 * 而不是先建一个空目录。详情页的同一动作叫「添加季」，因为那里已有系列、只是加一个季节点。
 */
const editable = useEditable();
useCreateEntryAction(() => (editable.value ? { label: '添加动画', run: () => openCreateEntry('series') } : null));
const listRef = useTemplateRef('listRef');

/**
 * 桌面一页 40 条；移动端两列每行 2 张，首次 12 条已够首屏与触底前滚动。
 * 只在进入首页时按当时的设备形态取一次：列表加载后不随尺寸变化重载，
 * 安卓壳页面也不会持续改变尺寸。
 */
const DESKTOP_PAGE_SIZE = 40;
const MOBILE_PAGE_SIZE = 12;
const deviceStore = useDeviceStore();
const pageSize = deviceStore.isMobile ? MOBILE_PAGE_SIZE : DESKTOP_PAGE_SIZE;

/**
 * 已经提示过的系列。
 *
 * 首页被 keep-alive 缓存，从详情页返回会再次触发 `onActivated`；
 * 同一个系列反复弹提示只会变成噪声，所以一部作品在一次会话里只提醒一次。
 */
let tippedId = '';

/**
 * 当前是否停在首页。
 *
 * 提示的标题要等数据层异步返回，这期间用户可能已经点进详情页；
 * 回来时不能把提示弹到别的页面上。
 */
let pageActive = true;

/** 当前定位提示的句柄：离开首页要立刻关掉，不能跟着用户走到详情页 */
let locateNotice: { close: () => void } | null = null;

onActivated(() => {
	pageActive = true;
	void tipLastViewed();
});

/**
 * 离开首页时立刻收掉提示。
 *
 * 用 `onBeforeRouteLeave` 而不是只靠 `onDeactivated`：后者要等新路由的组件加载完成才触发，
 * 详情页分包的这几百毫秒里提示会跟着一起飘过去。这里在导航一开始就关闭，动画跑完时页面已经切走。
 */
onBeforeRouteLeave(() => {
	pageActive = false;
	closeLocateNotice();
});

// 兜底：keep-alive 离开时是 deactivated，没被缓存的情况由 unmount 收尾
onDeactivated(() => {
	pageActive = false;
	closeLocateNotice();
});

onUnmounted(() => {
	pageActive = false;
	closeLocateNotice();
});

/**
 * 「上次浏览」定位提示。
 *
 * 只在有历史、且这部作品还没提醒过时弹一次。标题从数据层缓存取，取不到就静默跳过——
 * 一个可选提示不值得为它发额外请求，也不该拦住首页。
 */
async function tipLastViewed() {
	await library.initialize();
	const seriesId = library.lastViewedId;
	if (!seriesId) {
		// 历史被清空后重置去重标记：之后再看到同一部作品仍应提醒
		tippedId = '';
		return;
	}
	if (seriesId === tippedId) {
		return;
	}
	try {
		const series = await useVideoStore().getSeriesDetail(seriesId);
		// 标题回来时用户已经走了：不弹，也不标记，下次回到首页还会提醒
		if (notifyLocate(seriesId, series.title || series.name)) {
			tippedId = seriesId;
		}
	} catch {
		// 记录指向已删除的系列：等下次扫描清理。标记掉，避免每次进首页都请求一次
		tippedId = seriesId;
	}
}

/**
 * 弹出定位提示。
 *
 * 用 notification 而不是 message：它带标题、能放一个按钮，10 秒不操作自动消失，
 * 不打断用户继续浏览。位置在窄屏下由全局样式收到顶栏下方。
 *
 * @returns 是否真的弹了；已经离开首页时返回 `false`，调用方据此决定要不要标记「已提示」
 */
function notifyLocate(seriesId: string, title: string) {
	if (!pageActive) {
		return false;
	}
	// 只留一条：重复进入首页时旧的还没消失，叠在一起没有意义
	closeLocateNotice();
	locateNotice = ElNotification({
		title: '继续上次观看',
		message: h('div', { class: 'locate-message' }, [
			h('span', { class: 'locate-name' }, title),
			h(
				ElButton,
				{
					class: 'locate-action',
					size: 'small',
					round: true,
					onClick: () => void locate(seriesId),
				},
				() => '定位',
			),
		]),
		position: 'top-right',
		duration: 10000,
		showClose: true,
		// 底部倒计时进度条：Element Plus 2.14 起 Notification 原生支持，跟随 duration 走完即关闭；
		// 颜色与高度在 `assets/elements/notification.scss` 里按主题覆写
		progress: { strokeWidth: 3 },
		customClass: 'index-locate',
	});
	return true;
}

/**
 * 关掉定位提示。
 *
 * 只关自己那一条，不用 `ElNotification.closeAll()`：错误提示等其它通知可能正开着，
 * 离开首页不该顺手把它们也清掉。
 */
function closeLocateNotice() {
	locateNotice?.close();
	locateNotice = null;
}

/**
 * 滚动到对应卡片。
 *
 * 关掉提示再滚：提示本身是浮层，留着会遮住刚滚到位的那一行。
 * 定位失败说明当前筛选条件把这部作品排除了，用一句轻提示收尾。
 */
async function locate(seriesId: string) {
	closeLocateNotice();
	const found = await listRef.value?.locateSeries(seriesId);
	if (!found) {
		ElMessage.info('当前筛选下没有这部作品');
	}
}
</script>

<style scoped lang="scss">
@use '@/scss/mixin/device.scss' as device;
@use '@/scss/token.scss' as token;

.index {
	// 工具条的高度不在这里写死：桌面两段式与窄屏展开态都由 `IndexFilterBar` 自己撑开，
	// 实测值经 `--filter-sheet-h` 发布给列表底部留白与「回到顶部」避让。
	width: 100%;
	flex: 1;
	display: flex;
	flex-direction: column;
}

// 工具条常驻在视口底部（桌面 fixed / 窄屏 sticky），列表再长也不用滚到末尾才能操作过滤
.list {
	flex: 1;
	// 桌面工具栏是 fixed 的悬浮条，不占文档流：留出它的高度 + 离底间距，
	// 否则最后一行卡片会被压在栏下面。高度由 `IndexFilterBar` 实测后发布到 `--filter-sheet-h`
	padding-bottom: calc(var(--filter-sheet-h, 76px) + var(--filter-float-gap, 12px) + 16px);
}

.filter {
	// 桌面工具栏以**整个屏幕**为基准，但要留出四周间隙：
	// 横向用与页面外框一致的 `$main-padding`（左侧对齐侧边栏/顶栏，右侧对齐内容列右沿），
	// 离底另留 `--filter-float-gap`（12px，与「回到顶部」的避让公式同步）。不能改用负 margin 铺出滚动容器——
	// `el-scrollbar__wrap` 有 padding-left 且 `overflow: auto`，超出部分会被裁掉
	// （实测左侧一截控件被切在半路），脱离文档流的 fixed 才能真正跨出这一层。
	--filter-float-gap: 12px;
	position: fixed;
	left: #{token.$main-padding};
	right: #{token.$main-padding};
	bottom: var(--filter-float-gap);
	width: auto;
	// 高度由内容决定（下排可能换行或展开时间轴），sticky 定位与占位都不依赖固定值
	// 必须高于卡片内部的所有层级（`.link` 10、`.drop-target::after` 30、`.merge-badge` 40）：
	// 这些 z-index 挂在 `.series-card`（未建立层叠上下文）的子元素上，会与外层直接比较，
	// 过滤栏只给 2 时会被滚到底部的卡片整块盖住。低于拖拽浮层（2600）与弹层。
	z-index: 100;
}

@include device.mobile {
	.index {
		--filter-bar-gap: calc(5px + #{token.$tabbar-height} + env(safe-area-inset-bottom, 0px));
		// 列表与它自己内部的列间距共用同一条基线：
		// `--list-gutter` 同时喂给「屏幕边到卡片」与「两列之间」，改一个数就整体收窄或放宽
		--list-gutter: 32px;
		// 过滤栏比列表内容左右各宽 4px：底部这条栏不需要和卡片留白对齐，
		// 贴边一点更稳，也不会在窄屏上显得被两侧挤扁。
		// 从 8px 收到 4px 是为了把宽度让给紧凑版面的三组开关
		// （320–360 宽的机型原本会把右侧展开按钮挤出栏外）
		--filter-bar-inset: 4px;
		// 留白不再由 `.index` 统一持有：过滤栏与列表的左右基线已经不同了
		padding-inline: 0;
	}

	// 卡片的左右留白仍由 `--list-gutter` 决定，减去页面容器自身的 `$mobile-padding`
	.list {
		padding-inline: calc(var(--list-gutter) - #{token.$mobile-padding});
	}

	// 高度交给内容：栏自己向上撑开（标签多就高），列表让出空间，不是浮在列表上
	.filter {
		// 窄屏没有「整屏悬浮」这回事：底部被标签栏占着，工具栏回到文档流里的 sticky，
		// 贴边内缩并浮在标签栏之上（sticky 会占位，列表不用再补 padding）
		position: sticky;
		left: auto;
		right: auto;
		bottom: var(--filter-bar-gap);
		padding-inline: var(--filter-bar-inset);
	}

	// sticky 已经占位，不需要为 fixed 那条预留底部空白
	.list {
		padding-bottom: 10px;
	}
}
</style>
