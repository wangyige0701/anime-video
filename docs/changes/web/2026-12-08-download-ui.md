# P10④：下载器设置、任务面板与网络换源入口

日期：2026-12-08
类型：功能

## 背景

P10 的最后一批：把服务端的下载引擎与任务表接到界面上。因为服务端改成了**手动刷新**（没有后台轮询），界面上的进度也必须按这个语义呈现——不能让用户以为它在实时更新。

## 做了什么

**接口层**（`web/src/api/download.ts`）

- 列表 / 创建 / 刷新 / 入库 / 标记完成 / 取消 / 重试 + `subscribeDownloadProgress()`；
- 全部 `silentError: true`：错误由抽屉内联显示，避免浮层与抽屉各弹一次（与上传同一条约定）。

**设置页「下载器」分组**（`components/setting/DownloadEngineCard.vue`）

- 类型（不用 / qBittorrent / aria2）、地址、用户名、密码；挂进 `views/setting/download.vue`；
- 密码**不回填**：留空 = 不改，placeholder 显示「已保存 ****abcd」；aria2 那一栏是 RPC 密钥，页面上写明；
- 「测试连接」打 `POST /settings/download/engine/probe`，它会真的登录一次，因此三项配置一起验。

**抽屉里的下载任务**（`components/library/SourceSearchDrawer.vue`）

- 每条资源多一个「交给下载器」——只在 `engine.configured` 时渲染（状态来自 `GET /data/downloads`，省一次设置请求）；
- 「本季下载」块：标题、状态、进度条、入库 / 重试 / 取消；进度条自绘 4px（不用 `el-progress`，它的 `status` 会把完成态强制染成 Element 绿色）；
- 「刷新进度」是**唯一**让数字动起来的动作，刷新时下完的任务顺手入库，因此刷新后要重拉列表；
- SSE `download.progress` 只用于合并服务端推来的快照（自动落位、其它窗口），按 taskId 覆盖，`state=removed` 删行。

**网络换源**

- 集卡片「更多」菜单新增「从网络更换片源」：同一个抽屉多传 `replaceEpisodeId`，任务 `kind=replace`；
- 入库成功通过 `onTaskPlaced` 通知详情页：换源带回 `idMapPatch` 时立刻 `applyIdMap()` 并关闭正在播的旧集，新增集只重取系列；
- 通知按 taskId 去重（SSE 与手动入库都会触发）。

## 验证

- `pnpm --filter web type-check`、`pnpm --filter web build`、标签闭合检查通过；
- 全量 `vitest` **131 文件 / 1240 例通过**。

## 未验证

- 界面**没有起浏览器做视觉回归**：进度条、任务块、下拉菜单在五个主题下的观感，以及「交给下载器」的实际点击链路都需要真机点一遍。
- 需要真下载器（qBittorrent / aria2）才能端到端验证「搜索 → 交给下载器 → 刷新 → 入库」。
