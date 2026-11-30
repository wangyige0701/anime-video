# 播放器命令层、平台适配与快捷键集中

- 日期：2026-11-30
- 模块：web
- 类型：重构
- 涉及模块：web

## 背景

播放器组件之间此前依赖 `defineExpose` + 父组件 ref 反向调用：`VideoCore` 调 `VideoPlayer.shot()`、`VideoController` 调 `VideoEpisodes.prev/next()`、模板里调 `VideoController.autoNext()`。一次“播下一集”要跨三个组件、两种通信方式；同一份播放列表索引在 `VideoEpisodes`、`VideoController`、`VideoPlayer` 各算一遍。

键盘动作分散在四个组件注册，且回到开头、上一集、下一集、倍速、连播只有动作没有按键映射，按钮 tooltip 会渲染成空括号。全屏状态由控制器监听 `fullscreenchange` 写 store，平台 API（`document.fullscreenElement`）散落在四个文件，移动端无法替换。

## 目标与取舍

- 新增 `player/commands.ts` 作为唯一跨组件入口：换集、自动连播、`seekBy`/`backToStart`、截图、全屏。组件只调命令，不持有别的组件实例。
- 新增 `player/platform.ts` 隔离全屏 API（含 `webkitRequestFullscreen` 回退与静默失败），为 Electron / 安卓 WebView 留替换点；本次只覆盖全屏，剪贴板、后台暂停、返回键留给下一阶段。
- 移除 `canPlayNextEpisode` 镜像状态：前后集由命令层按 playlist + 当前集派生，去掉渲染期写 store 的历史包袱。
- 快捷键集中到 `video/hooks/usePlayerKeyboard.ts` 注册一次，并补齐全部动作的物理按键。
- 预览链路不再上抛：hover 与预览图请求都收进 `VideoTimeline`，控制器不再转发 `hoverTime`/`hoverEnd`，`VideoCore` 不再持有播放器 ref。
- 不做 `MediaTransport`：`<video>`、hls.js、源版本竞态改动面大，本次只把“对外能力”收成 `PlayerDriver` 接口。

## 涉及文件

| 文件                                                                 | 改动                                      | 原因                                   |
| -------------------------------------------------------------------- | ----------------------------------------- | -------------------------------------- |
| `web/src/player/commands.ts`                                         | 新增命令层                                | 换集、连播、seekBy、截图、全屏统一入口 |
| `web/src/player/platform.ts`                                         | 新增平台适配                              | 全屏 API 与 WebKit 前缀回退            |
| `web/src/video/hooks/usePlayerKeyboard.ts`                           | 新增唯一注册点                            | 13 个动作集中绑定到命令/状态           |
| `web/src/keyboard/{action,config,info}.ts`                           | 新增 `Close`、补齐按键、修正拼写          | tooltip 文案与按键一致                 |
| `web/src/stores/player.ts`                                           | 删镜像状态、按功能分组返回                | 读写相邻，便于定位                     |
| `web/src/player/state/playback.ts`                                   | 新增 `isPreviewAvailable`                 | 预览图可用性属于当前源                 |
| `web/src/video/components/VideoCore.vue`                             | 绑定 playlist、注册全屏目标、集中快捷键   | 去掉子组件 ref 与事件转发              |
| `web/src/video/components/VideoController.vue`                       | 按钮改调命令、文案改 computed             | 模板不再拼字符串、不再判断状态         |
| `web/src/video/components/VideoEpisodes.vue`                         | 只渲染列表，切集走命令                    | 删除索引/边界/快捷键逻辑               |
| `web/src/video/components/VideoPlayer.vue`                           | 注册 driver，去掉 emits 与 `defineExpose` | 父组件不再持有媒体实例                 |
| `web/src/video/components/VideoTimeline.vue`                         | 内嵌预览请求                              | 悬停数据不再跨两层组件                 |
| `web/src/components/detail/VideoBox.vue`                             | 删除全局 Esc 监听                         | 关闭改由 `Close` 动作触发              |
| `web/test/player/commands.test.ts`、`web/test/keyboard/info.test.ts` | 新增 5 + 2 条用例                         | 命令边界与快捷键覆盖                   |

## 行为变化与兼容性

- 新增按键：`[`/`]` 上下集、`Home` 回到开头、`A` 连播、`R` 倍速、`Esc` 关闭播放器；原有 `Space`/`S`/`F`/方向键不变。
- 截图、全屏、上下集、连播、回到开头的按钮行为不变，但不再经过组件 ref。
- 最后一集结束仍会退出全屏；自动连播仍受偏好与“是否有下一集”双重限制。
- 切集等待期间若播放器被关闭，不再在关闭后恢复播放（`switchEpisode` 校验身份）。

## 验证

- `pnpm --filter web type-check` 通过。
- `pnpm exec vitest run`：61 个测试文件、575 条用例全部通过（新增命令层 5 条、快捷键文案 2 条）。
- `pnpm --filter web build` 通过。
- 手工验证项（未启动本地服务）：
    1. 播放器内选集、上一集/下一集、自动连播、最后一集退出全屏；
    2. 新快捷键逐项触发，tooltip 显示对应按键；
    3. 截图复制、全屏切换与退出、Esc 关闭播放器；
    4. 关闭播放器后再进入，最近观看标注与进度恢复正常。

## 关联文档

- `docs/modules/web/player-architecture.md`
- `web/AGENTS.md`「播放器现有架构」「快捷键方案」
