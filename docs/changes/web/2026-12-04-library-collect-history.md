# 收藏与浏览历史：本地存储、排序、多选删除与「最近浏览」标注

- 日期：2026-12-04
- 模块：web
- 类型：功能

## 背景

侧边栏与底部标签栏早就有「收藏」「历史」两个入口，但两个页面都是空壳（只有 `definePage`），点进去什么都没有。用户需要：收藏按自己的顺序排列、能改顺序、能删；历史按浏览时间倒序且**每次浏览后立刻反映最新顺序**；首页还要能一眼看出上次看的是哪部。

## 目标与取舍

- 数据只存本地，复用现有 `@/storage`（IndexedDB → localStorage → 安卓 SQLite）三套引擎，不新增服务端接口：收藏/历史是「这台设备上的人」的偏好，换设备不同步正是期望行为。
- 列表项复用首页的 `SeriesCard`，栅格列数与首页共用一份 SCSS mixin，避免两个页面宽度漂移。
- 收藏顺序用「整表重写 `position`」表达，不存成 settings 里的 JSON 数组：这样三种引擎行为一致，SQLite 也能直接按列排序；收藏量级只有几十上百条，重写成本可以忽略。
- 历史按 `seriesId` 做主键、再次浏览覆盖旧行：列表里出现重复条目既占位置，也让「上次看的是哪部」变得不确定。
- 首页标注做成「左上角胶囊 + 海报内描边」，不改卡片结构：合并角标已占右上角，标题在图片下方，左上角是唯一既不打架又足够醒目的位置。
- 批量删除用「两段式确认」（点一次切确认态、4 秒内再点才执行）而不是弹窗：本地数据的清理不值得打断浏览，但也不该一点就没。

## 涉及文件

| 文件                                                                          | 改动                                                    | 原因                                   |
| ----------------------------------------------------------------------------- | ------------------------------------------------------- | -------------------------------------- |
| `web/src/storage/schema.ts`                                                   | 新增 `collect_state` / `history_state`，`version` 1 → 2 | IndexedDB 只在版本变化时建新对象仓库   |
| `web/src/utils/libraryStorage.ts`                                             | 新增：两张表的读写映射                                  | 与 `videoInfoStorage` 同层，只做表映射 |
| `web/src/utils/library.ts`                                                    | 新增：排序、去重、上限、按 id 取系列                    | 纯函数便于测试                         |
| `web/src/utils/useBulkSelect.ts`                                              | 新增：多选状态机与两段式删除                            | 收藏页与历史页共用                     |
| `web/src/stores/library.ts`                                                   | 新增：收藏/历史状态与动作                               | 内存是写入源，页面只读                 |
| `web/src/components/index/SeriesCard.vue`                                     | 新增最近浏览标注、收藏/移除按钮、多选标记               | 三个页面共用同一张卡片                 |
| `web/src/components/index/IndexList.vue`                                      | 新增 `markLastViewed` 与卡片收藏入口                    | 首页标注与收藏                         |
| `web/src/components/index/SeriesGrid.vue`                                     | 新增：可排序/可移除/可选中的栅格                        | 收藏页与历史页共用                     |
| `web/src/components/detail/DetailCollect.vue`                                 | 新增：详情页星标按钮                                    | 详情页也能收藏                         |
| `web/src/views/collect.vue`、`history.vue`                                    | 从空壳改为完整页面                                      | 列表、排序、管理、空态                 |
| `web/src/views/index.vue`                                                     | 传 `mark-last-viewed`                                   | 只在首页标注                           |
| `web/src/views/[seriesId]/[name].vue`                                         | 记录浏览、加收藏按钮、窄屏标题独占一行                  | 窄屏下标题会被按钮压成竖排             |
| `web/src/main.ts`                                                             | 启动时预热 library store                                | 避免首帧没有标注、下一帧才补           |
| `web/src/scss/mixin/series-grid.scss`、`list-toolbar.scss`                    | 新增共享 mixin                                          | 两页与首页共用列数/按钮样式            |
| `test/web/library.test.ts`、`storage-schema.test.ts`、`native-bridge.test.ts` | 新增/更新用例                                           | 纯逻辑与表结构                         |

## 实现要点

- **库版本必须跟着表走**：`PLAYER_STORAGE_SCHEMA.version` 决定 IndexedDB 的库版本，只加表不改版本，老库不会触发 `onupgradeneeded`，新表的读写会抛事务错误。已知副作用：升级瞬间若有另一个标签页占着旧版本，`onblocked` 会让打开失败并回退到 localStorage（既有机制，不是本次引入）。
- **写入路径**：收藏任何变更都调 `LibraryStorage.writeCollect(ids)`，按新顺序写 `position` 并删除不在列表里的行；历史单行覆盖写，超限时把被挤出的 id 一并删掉。写入失败只 `console.warn`，内存态保持可用——本地存储不可用时页面仍要能打开。
- **历史刷新**：详情页 `onMounted` 拿到详情成功后调 `libraryStore.markViewed(seriesId)`，内存顺序立刻变化，首页标注与历史页重挂载都能看到最新结果；不依赖事件或轮询。
- **多选拦截**：`SeriesCard` 在根节点用**捕获阶段**的 click 拦截并 `preventDefault()`。`router-link` 的导航挂在 `<a>` 的冒泡阶段，晚于捕获，这是 `@click` 直接绑在链接上拦不住的原因（实测会跳走）。只拦 `.link` 内部，右下角按钮与合并角标不受影响。
- **拖拽与多选互斥**：进入多选后页面传 `sortable=false`，`SeriesGrid` 用 `draggable.option('disabled', true)` 关掉——`useDraggable` 的选项只在初始化时读一次，直接改 prop 不会生效。
- **窄屏标题行**：详情页窄屏下标题行只有约 214px，收藏按钮（30px）加上「同步 Bangumi」（126px）会把标题压成 38px 一列竖排。改为窄屏下标题 `flex: 1 1 100%` 独占一行、按钮换到下一行。

## 行为变化与兼容性

- 新增两张本地表，老数据（播放进度、设置）不受影响；首次升级会执行一次 IndexedDB 版本迁移。
- 首页卡片新增右下角收藏按钮（桌面悬停显示、触屏常显），点击会弹出「已加入收藏 / 已取消收藏」；首页、搜索结果的卡片都有。
- 首页最近浏览的那张卡片左上角出现「最近浏览」胶囊与海报内描边；清空历史后标注消失。
- 收藏页支持拖动排序（触屏长按），管理模式下可多选批量移除；历史页支持单条删除、管理模式下批量删除，以及原有的整表清空。
- 详情页标题旁新增星标按钮，手机与只读设备同样可用（收藏是纯本地行为）。

## 验证

- `pnpm --filter web type-check`、`pnpm exec vitest run`（811 用例）、`node scripts/check-vue-tags.mjs` 全部通过。
- Edge + playwright-core 实测：首页悬停出现按钮并切换收藏态、标注随第二次浏览移动、收藏拖动排序刷新后保持、触屏长按排序生效、两段式批量删除清空列表并同步取消首页星标、多选态点卡片不跳转、多选态拖拽不改变顺序、历史页单项与批量删除、搜索页不出现标注、窄屏标题换行后不再竖排。
- 未验证：真机安卓（模拟器已关闭，按既有约定不做）。预览库没有真实海报，标注对比度是在注入渐变背景后评估的。

## 关联文档

- `web/AGENTS.md`「收藏与浏览历史」
- `web/AGENTS.md`「首页过滤与排序」（列表栅格与卡片层级的既有约定）
