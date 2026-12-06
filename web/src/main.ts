import '@/assets/iconfont.scss';
import '@/assets/root.scss';
import '@/assets/main.scss';
import '@/assets/elements.scss';

import { createApp } from 'vue';

import App from './App.vue';
import router from './router';
import { installNativeBackHandler } from './native/back';
import { installSystemBars } from './native/systemBars';
import { pinia } from './stores/pinia';
import { useLibraryStore } from './stores/library';
import { usePlayerStore } from './stores/player';
import { useThemeStore } from './stores/theme';
import { flushStorage, getStorageDatabase } from './storage';
import { applyPendingIdMap } from './utils/idMigration';

const app = createApp(App);

// Pinia 实例单独导出：`openDialog()` 为对话框新建独立应用时要复用同一份状态
app.use(pinia);
app.use(router);

// 物理返回：安卓壳先问页面「这层能不能退」，页面没有上一页时才交给壳做「再按一次退出」
installNativeBackHandler(router);

app.mount('#app');

// 状态栏底色跟随主题；浏览器里没有桥，函数自己跳过。
// 必须放在 mount 之后：主题 class 由 `App.vue` 的 setup 挂到根节点上，
// 提前读只能拿到没有主题的默认值。
installSystemBars(() => useThemeStore().theme);

// 本地数据按表防抖写入（最长 500ms），切后台或关闭前补一次冲刷：
// 安卓 WebView 进入后台后进程可能被直接回收，这段窗口内的进度会丢
document.addEventListener('visibilitychange', () => {
	if (document.hidden) {
		void flushStorage();
	}
});

// 库迁移后把本地历史/收藏/进度接到新 id。没有映射或请求失败都静默跳过：
// 它只影响旧记录能否点开，不该阻塞首屏。
// **必须先于 `useLibraryStore().initialize()`**：两边都读写同一批表，先读后改会让
// store 缓存住旧 id（首屏「上次浏览」标注丢失、点历史打开旧 id 404），直到刷新页面才恢复。
void getStorageDatabase()
	.then((database) => applyPendingIdMap(database))
	.catch(() => undefined)
	.finally(() => useLibraryStore().initialize());
document.addEventListener('pagehide', () => void flushStorage());

// 播放器偏好（音量、自动连播、字幕开关等）在首屏并不需要立刻可用，
// 如果在这里 `await`，入口脚本会等所有本地存储读取完成才挂载应用，白白拖慢首屏。
// store 里的字段都是响应式的，读取完成后会自动同步到界面。
void usePlayerStore()
	.initialize()
	.catch((error: unknown) => {
		console.warn('[player] 读取播放器偏好失败', error);
	});

// 收藏与浏览历史：由上面的 id 映射链在重映射完成后读取（见注释），这里不再单独触发。
