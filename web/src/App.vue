<template>
	<el-config-provider :locale="zhCn">
		<!--
			未配对设备：业务请求一律 401，渲染主界面只会得到空白页面加一串红字；
			直接给配对与下载入口，手机用户才走得通「先装客户端再配对」这条路
		-->
		<PairingGate v-if="pairingGate" />
		<el-container v-else class="container" :class="deviceStore.className">
			<el-header class="header" :class="{ 'is-scrolled': headerScrolled }">
				<div class="header-left">
					<GlobalActions />
				</div>
				<Search />
				<div class="header-right">
					<SystemInfo />
				</div>
			</el-header>
			<el-main class="main">
				<el-scrollbar ref="scrollbar" class="main-scroll" view-class="main-container" @scroll="onScroll">
					<div class="scroll-container">
						<!-- 详情页/季页换资源 id 时重建实例，避免复用旧页面数据（见 viewKeyOf） -->
						<router-view v-slot="{ Component, route: viewRoute }">
							<Transition
								:name="routeTransitionName"
								:css="!!routeTransitionName"
								@before-leave="onRouteBeforeLeave"
								@after-leave="onRouteAfterLeave"
								@leave-cancelled="onRouteAfterLeave"
							>
								<keep-alive :include="[WebRoute.INDEX]">
									<component :is="Component" :key="viewKeyOf(viewRoute)"></component>
								</keep-alive>
							</Transition>
						</router-view>
					</div>
				</el-scrollbar>

				<Sidebar />
				<FloatingTools
					:top-visible="scrolled > BACK_TO_TOP_THRESHOLD"
					:add-label="createEntryAction?.label"
					@top="backToTop"
					@add="startCreateEntry"
				/>
			</el-main>
		</el-container>

		<!-- 首次全量数据请求与路由分包下载共用同一层遮罩，只换提示文案 -->
		<GlobalLoading :visible="!!loadingTip" :tip="loadingTip" />

		<!--
			移动端没有浏览器刷新按钮：首屏数据或页面分包加载失败后必须给出恢复入口，
			否则用户只能看到空列表/旧页面。未配对时由 PairingGate 自己接管界面，不再叠一层。
		-->
		<LoadFailure
			v-if="!pairingGate && loadFailed"
			title="视频数据加载失败"
			message="无法从服务端读取片库数据。请确认服务端已启动、手机与电脑在同一局域网，然后重试。"
			@retry="retryLoad"
		/>
		<LoadFailure
			v-else-if="!pairingGate && routeLoadFailed"
			title="页面加载失败"
			message="页面资源没有下载完成，可能是网络中断或服务端正在重启。重新加载即可恢复。"
			@retry="reloadPage"
		/>
	</el-config-provider>
</template>

<script setup lang="ts">
import zhCn from 'element-plus/es/locale/lang/zh-cn';
import { onBeforeMount, onBeforeUnmount, onMounted, useTemplateRef } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { WebRoute } from '~shared/web-route-config';
import { useVideoStore } from './stores/video';
import { useDeviceStore } from './stores/device';
import { routeNameOf, runCreateEntry, useCreateEntryActionState } from '@/utils/createEntryRegistry';
import { endReachedEmitter } from './events/end-reached';
import { useThemeStore } from './stores/theme';
import { useImageSettingsStore } from './stores/imageSettings';
import { useSystemStore } from './stores/system';
import { routeLoadFailed, routeLoading } from './router/loading';
import { viewKeyOf } from './router/view-key';
import { setScrollTarget } from './router/scroll';
import { resolveRouteTransitionName } from './router/transition';
import { scrollHeightGap } from './utils/scroll';
import { ensurePermission, usePairingGate } from './utils/permission';
import FloatingTools from './components/common/FloatingTools.vue';
import LoadFailure from './components/common/LoadFailure.vue';
import PairingGate from './components/common/PairingGate.vue';

useThemeStore().initialize();
const systemStore = useSystemStore();
const videoStore = useVideoStore();
/** 未配对时用配对页替代整个界面 */
const pairingGate = usePairingGate();

/** 滚过这个距离才显示回到顶部按钮：顶部附近没有可回的位置，出现反而碍事 */
const BACK_TO_TOP_THRESHOLD = 400;

/**
 * 滚过这么多像素后加强 header 的分隔。
 *
 * 取小值而不是 0：触控板上滚一点点就会有 1~2px 的抖动，0 会让边框反复闪烁。
 */
const HEADER_SCROLLED_THRESHOLD = 8;

const scrollbarRef = useTemplateRef('scrollbar');
const scrolled = ref(0);
const route = useRoute();
const router = useRouter();
const deviceStore = useDeviceStore();

/**
 * 移动端路由切换的滑动方向。
 *
 * 空串表示这次切换不播放动画（桌面、底部标签之间、设置子路由、减少动效）。
 * 方向由 `history.state.position` 的前后变化判断，纯规则在 `router/transition.ts`。
 */
const routeTransitionName = ref('');

function readHistoryPosition(): number | null {
	if (typeof window === 'undefined') {
		return null;
	}
	const state = window.history.state as { position?: unknown } | null;
	return typeof state?.position === 'number' ? state.position : null;
}

let lastHistoryPosition = readHistoryPosition();

router.afterEach((to, from, failure) => {
	if (failure) {
		return;
	}
	const position = readHistoryPosition();
	routeTransitionName.value = resolveRouteTransitionName({
		from,
		to,
		position,
		previousPosition: lastHistoryPosition,
		isMobile: deviceStore.isMobile,
		reducedMotion:
			typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true,
	});
	lastHistoryPosition = position;
});

/**
 * 离场页在过渡期间固定到切换瞬间的可视位置。
 *
 * 新页面会立即接管文档流，`scrollGuard` 随后把容器滚到新页的起始位置；旧页面若还留在流里
 * 既会撑高容器也会跟着滚到顶部（从长列表点进详情时会看到列表闪回顶部）。固定定位后旧页面
 * 停在原地滑出，视觉上才像原生推入/返回。
 */
const ROUTE_LEAVE_INLINE_PROPERTIES = ['position', 'top', 'left', 'width', 'height', 'margin', 'box-sizing'] as const;

function onRouteBeforeLeave(el: Element) {
	if (!routeTransitionName.value) {
		return;
	}
	const target = el as HTMLElement;
	const rect = target.getBoundingClientRect();
	target.style.position = 'fixed';
	target.style.top = `${rect.top}px`;
	target.style.left = `${rect.left}px`;
	target.style.width = `${rect.width}px`;
	target.style.height = `${rect.height}px`;
	target.style.margin = '0';
	target.style.boxSizing = 'border-box';
}

/** keep-alive 缓存的页面离场后还会再挂回来，过渡加的固定定位样式必须清掉 */
function onRouteAfterLeave(el: Element) {
	const target = el as HTMLElement;
	for (const property of ROUTE_LEAVE_INLINE_PROPERTIES) {
		target.style.removeProperty(property);
	}
}

/**
 * 当前页面的「添加」动作。
 *
 * 只有首页（添加动画）与系列详情页（添加季）会登记，其余页面（收藏 / 历史 / 设置 /
 * 搜索）一律为 `null`，悬浮工具据此不渲染添加入口。判定放在注册表里按路由名做，
 * 不在这里列白名单：新页面不需要记得「我要屏蔽」，没登记就是没有。
 */
const createEntryAction = useCreateEntryActionState();

/** 路由名与登记时保持同一个口径（非字符串名按空串，匹配不到任何登记） */
const routeName = computed(() => routeNameOf(route));

function startCreateEntry() {
	void runCreateEntry(routeName.value);
}

function onScroll({ scrollTop }: { scrollTop: number }) {
	scrolled.value = scrollTop;
	notifyEndReached(scrollTop);
}

/** 内容已经滑到 header 下方，需要更明确的分层 */
const headerScrolled = computed(() => scrolled.value > HEADER_SCROLLED_THRESHOLD);

/** 平滑回到顶部；滚动容器是 el-scrollbar 的 wrap，`window` 不参与 */
function backToTop() {
	scrollbarRef.value?.wrapRef?.scrollTo({ top: 0, behavior: 'smooth' });
}

/**
 * 把主滚动容器交给路由层，供返回时恢复位置。
 *
 * 直接改原生 wrap 的 `scrollTop`：同步生效并照常派发 scroll 事件，
 * el-scrollbar 的滚动条与内部状态随之更新；用实例的 `setScrollTop` 是异步的，
 * 恢复时的逐帧重试会读不到刚设进去的值而反复重试。
 */
onMounted(() => {
	const scrollbar = scrollbarRef.value;
	if (!scrollbar) {
		return;
	}
	setScrollTarget({
		get: () => scrollbar.wrapRef?.scrollTop ?? 0,
		set: (top) => {
			const wrap = scrollbar.wrapRef;
			if (wrap) {
				wrap.scrollTop = top;
			}
		},
	});
});

onBeforeUnmount(() => {
	setScrollTarget(null);
});

/**
 * 全局遮罩的提示文案。
 *
 * 首次进入时全量数据还在请求，此时优先提示数据加载；
 * 数据就绪后切换路由，才提示页面（分包脚本）加载。
 */
const loadingTip = computed(() => {
	if (videoStore.loading && !videoStore.initialized) {
		return '正在加载视频数据…';
	}
	if (routeLoading.value) {
		return '正在加载页面…';
	}
	return '';
});

/**
 * 只有「请求已结束且仍未初始化」才算失败；加载过程中由居中的遮罩负责提示，
 * 避免错误层与加载层同时出现闪一下。
 */
const loadFailed = computed(() => videoStore.loadFailed && !videoStore.initialized && !videoStore.loading);

/** 首屏数据失败后重试：数据层保留 initialized=false，再次 initialize 会重新请求 */
async function retryLoad() {
	await videoStore.initialize();
}

/** 路由分包失败或需要彻底复位时重载整个页面；WebView 里同样等价于浏览器刷新 */
function reloadPage() {
	window.location.reload();
}

/**
 * 触底判定的距离：离底部还有这么多像素就当作到底。
 *
 * 不能只留 1px 容差。手机上 `clientHeight` 是取整值，而容器实际高度带小数
 * （`1067.333`），浏览器允许的最大 `scrollTop` 也是小数，于是
 * `scrollTop + clientHeight` 永远比 `scrollHeight` 少零点几像素——el-scrollbar 自带的
 * `end-reached` 用严格比较（`scrollHeight <= clientHeight + scrollTop`），
 * 在 dpr ≠ 1 的屏幕上滚动到底也一次都不会触发，桌面（dpr = 1）却是好的。
 *
 * 提前 32px 触发既是容差，也让加载在「快到底」时就开始，不会滑到手指抵住边缘才出内容。
 */
const END_REACHED_DISTANCE = 32;

/** 本轮是否已经因为触底发过请求；离开底部区域后重置，避免在底部反复滚动重复翻页 */
let endReachedLatched = false;

/**
 * 换页时一定要解锁。
 *
 * 新页面可能一打开就贴在底部（内容不足一屏、或路由切换时滚动位置尚未归零），
 * 此时不会产生「离开底部区域」的滚动事件，锁会一直带到下一页，
 * 那一页再怎么滚到底都不会加载。
 */
watch(
	() => route.fullPath,
	() => {
		endReachedLatched = false;
	},
);

/**
 * 触底通知。
 *
 * 不用 el-scrollbar 的 `end-reached`：它的判定缺浮点容差（见上），
 * 而且 `distance > 0` 时它自己还有一套「同方向只触发一次」的状态锁，
 * 加载完继续往下滑反而再也不会触发。这里只按几何位置判断，语义简单。
 */
function notifyEndReached(scrollTop: number) {
	const wrap = scrollbarRef.value?.wrapRef;
	if (!wrap) {
		return;
	}
	// 用 rect 的精确高度：`clientHeight` 取整会正好吃掉上面那零点几像素
	const height = wrap.getBoundingClientRect().height;
	if (scrollHeightGap(wrap.scrollHeight, scrollTop, height) > END_REACHED_DISTANCE) {
		endReachedLatched = false;
		return;
	}
	if (endReachedLatched) {
		return;
	}
	endReachedLatched = true;
	endReachedEmitter.emit('endReached', { direction: 'bottom' });
}

onBeforeMount(async () => {
	// 必须先确认配对状态再拉数据：未配对设备的请求一律 401，先发出去只会得到一串
	// 「本设备尚未配对」的弹窗，而这时本该显示配对入口。多等一个本机/局域网往返是值得的。
	await ensurePermission();
	if (pairingGate.value) {
		return;
	}
	systemStore.start();
	// 图片压缩阈值要先于首屏渲染读出来，否则第一屏会按默认阈值多压或少压几张
	await Promise.all([videoStore.initialize(), useImageSettingsStore().initialize()]);
});

onBeforeUnmount(() => {
	systemStore.stop();
});
</script>

<style scoped lang="scss">
@use '@/scss/mixin/device.scss' as device;
@use 'sass:map';
@use '@/scss/token.scss' as token;

.container {
	width: 100%;
	height: 100%;
	overflow: hidden;
	background: map.get(token.$theme, 'bg');
}

.header {
	--el-header-height: #{token.$header-height};
	width: 100%;
	display: flex;
	align-items: center;
	justify-content: center;
	position: fixed;
	top: 0;
	left: 0;
	background: map.get(token.$theme, 'header-bg');
	// 与页面共用同一片渐变，只靠一条底边亮线和投影划分层次。
	// 换底色会和渐变硬切，看起来像顶部贴了一块深色板。
	backdrop-filter: blur(14px) saturate(1.15);
	z-index: 100;
	box-shadow:
		inset 0 -1px 0 rgba(#fff, 0.3),
		0 4px 12px rgba(#000, 0.2);
	transition: box-shadow 0.24s ease;

	// 内容滑到 header 下方后线更亮、投影稍远，强调它压在内容之上
	&.is-scrolled {
		box-shadow:
			inset 0 -1px 0 rgba(#fff, 0.38),
			0 6px 16px rgba(#000, 0.26);
	}
	.header-left,
	.header-right {
		height: 100%;
		flex: 1;
		overflow: hidden;
	}
	.header-right {
		display: flex;
		align-items: center;
		justify-content: flex-end;
	}
}

.main {
	width: 100%;
	height: 100%;
	overflow: hidden;
	padding-top: 0;
	padding-left: calc(token.$menu-width + token.$main-padding);
	padding-right: 0;
	padding-bottom: 0;
	// 滚动条配色由 assets/elements/scrollbar.scss 统一提供，这里只补主容器的层级与内边距。
	// **只认直接子级**：`:deep(.el-scrollbar__wrap)` 会命中页面里所有嵌套的 el-scrollbar
	// （设置页的回收站列表、图片清理列表…），让它们在左侧凭空多出 30px。
	:deep(.main-scroll > .el-scrollbar__wrap) {
		padding-left: token.$main-padding;
	}
	:deep(.el-scrollbar__bar) {
		z-index: 999;
	}
	// 路由滑动时页面横向平移，不能让主容器跟着出现横向滚动条或可横向拖走
	:deep(.main-scroll > .el-scrollbar__wrap) {
		overflow-x: hidden;
	}
	:deep(.main-container) {
		display: flex;
		flex-direction: column;
		min-height: 100%;
		padding-right: token.$main-padding;
		padding-bottom: token.$main-padding;
	}
}

.scroll-container {
	width: 100%;
	display: flex;
	flex-direction: column;
	flex: auto;
	padding-top: calc(token.$main-padding + token.$header-height);
}

/**
 * 窄屏：导航移到底部，左侧不再为浮动侧边栏留白。
 *
 * 桌面版把侧边栏的开销（100 + 30）写进 `.main` 的 padding，手机上这笔开销
 * 等于拿走三分之一的屏幕，所以这里归零，横向留白改用 `$mobile-padding`。
 * 底部还要垫出标签栏的高度，否则最后一行内容会被压在标签栏下面。
 */
/**
 * 移动端页面滑动过渡。
 *
 * 前进：新页从右侧盖上来，旧页往左让出一截；返回：旧页向右滑走，露出从左侧回位的新页。
 * 覆盖在上的那一页（前进的新页、返回的旧页）需要不透明底色，否则下面的旧页/新页会从
 * 卡片与文字之间透出来；底色复用页面同一份 `--theme-bg` 并固定在视口上，静止时与容器
 * 背景无缝一致。离场页的固定定位由 `onRouteBeforeLeave` 负责，这里只管位移与层级。
 */
.route-forward-enter-active,
.route-back-enter-active {
	transition: transform 0.26s cubic-bezier(0.22, 0.61, 0.36, 1);
	will-change: transform;
}

.route-forward-leave-active,
.route-back-leave-active {
	transition: transform 0.26s cubic-bezier(0.32, 0.72, 0, 1);
	will-change: transform;
	pointer-events: none;
}

.route-forward-enter-active,
.route-back-leave-active {
	z-index: 2;
	background: var(--theme-bg);
	background-attachment: fixed;
}

.route-forward-leave-active,
.route-back-enter-active {
	z-index: 1;
}

.route-forward-enter-from,
.route-back-leave-to {
	transform: translate3d(100%, 0, 0);
}

.route-forward-leave-to,
.route-back-enter-from {
	transform: translate3d(-24%, 0, 0);
}

@media (prefers-reduced-motion: reduce) {
	.route-forward-enter-active,
	.route-back-enter-active,
	.route-forward-leave-active,
	.route-back-leave-active {
		transition: none;
	}
}

@include device.mobile {
	.header {
		--el-header-height: #{token.$mobile-header-height};
		// 固定定位不跟随容器，刘海屏要自己让开安全区
		top: env(safe-area-inset-top, 0px);
		height: calc(token.$mobile-header-height + env(safe-area-inset-top, 0px));
		padding-left: calc(#{token.$mobile-padding} + env(safe-area-inset-left, 0px));
		padding-right: calc(#{token.$mobile-padding} + env(safe-area-inset-right, 0px));
		gap: 8px;
	}

	// 左右两组原来是 flex: 1（basis 0），窄屏下会被搜索框挤到 0 宽并隐藏。
	// 选择器必须带 `.header` 前缀：基础样式挂在 `.header .header-left` 上，只写类名压不过它
	.header .header-left,
	.header .header-right {
		flex: 0 0 auto;
	}

	.main {
		padding-left: 0;

		:deep(.main-scroll > .el-scrollbar__wrap) {
			padding-left: token.$mobile-padding;
		}

		:deep(.main-container) {
			padding-right: token.$mobile-padding;
			padding-bottom: calc(#{token.$tabbar-height} + env(safe-area-inset-bottom, 0px) + #{token.$mobile-padding});
		}
	}

	.scroll-container {
		padding-top: calc(token.$mobile-padding + token.$mobile-header-height + env(safe-area-inset-top, 0px));
	}
}
</style>
