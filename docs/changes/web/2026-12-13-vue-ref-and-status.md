# 模板引用与布尔状态统一

## 背景

`web/AGENTS.md` 已经写明「模板引用只允许 `useTemplateRef('ref名称')`，且不要传泛型」，但代码里仍有 5 处带泛型的写法、1 处 `ref<HTMLInputElement>()` 承接 `<input>`，以及 2 个只挂不用的悬空 `ref`。布尔开关则仍大量使用 `ref(false)` + `xxx.value = true/false`，与 `status-ref` 的既有用法并存。

## 改动

### 模板引用

- 去掉泛型：`DetailSeason.rootRef`、`CreateEntryDrawer.step0Form/confirmForm`、`SourceSearchDrawer.resultRef`、`views/index.listRef`；类型交给 `vue-tsc` 从模板推断。
- `UploadVideoDialog` 的 `<input ref="inputRef">` 没有任何消费方，删除 `ref` 与 `ref<HTMLInputElement>()` 声明。
- `VideoController` 的 `subtitleRef`、`VideoCore` 的 `volumeIcon` 只写在模板里、脚本从未声明/使用，属于悬空引用，删除。
- `DetailSeason` 的 `$el` 在去掉泛型后是 `any`，改用 `as HTMLElement | undefined` 收窄（不能在 `any` 上调用 `querySelector<T>`），`closest()` 去掉多余泛型。

### 布尔状态

`useVueStatusRef` 承接组件与 UI composable 里**成组**的开关状态（模板要读、或一个单元里不止一个开关），写入只走 `onXxx()` / `offXxx()` / `toggleXxx()`：

- 详情页：收藏入口之外的日期/状态/类型弹层显隐、简介编辑与折叠、图片管理上传、季面板菜单与吸顶、主季弹层、搜索范围弹层、同步提示展开、同步流程 `started`。
- 首页：过滤栏收起与左右滚动提示、过滤选项悬停与可展开、拖拽翻面、成员面板、时间轴悬停与拖动（`useTimeAxisSelection` 返回 `status`）。
- 新建/资源/上传抽屉：提交、检索、加载更多、图片读取、精确时间弹层、拖拽与开始。
- 设置页：客户端刷新/重置/设备读取/配对开关、图片清理扫描/删除/完成提示。
- 播放器：控制器拖动标志、选集抽屉、预览加载。
- 其他：`PairingGate` 提交、`useBulkSelect` 多选与确认、历史页清空、详情页合并成员就位。

**只回传布尔值的入口**（`v-model` / `v-model:visible` / `@visible-change` / `@update:editing`）不直接赋值，统一加一个 `setXxx(value: boolean)` 翻译成 on/off。

**边界**：`player/state/*`、Pinia 数据就绪标记、`routeLoading`、`utils/permission` 的配对状态属于领域状态，保留 `ref` 与各自具名 setter，不改成 status ref。**只有一个布尔、又只在纯 TS 内部用的**（如 `utils/dialog`、`utils/drawer` 的宿主 `visible`）同样保留 `ref`——套状态引用是给模板语义化和成组开关用的，不是所有 `ref(false)` 都要换。

## 验证

- `vue-tsc --build` 通过（首次暴露的 `status` 重名与 `querySelector<T>` 已修）。
- `check-undefined`（575 文件）、`check-vue-tags` 通过。
- `web/src` 组件内已无 `ref(false)` / `ref(true)`。
