# 平台层按领域拆分并接入后台暂停与屏幕常亮

- 日期：2026-11-30
- 模块：web
- 类型：重构
- 涉及模块：web

## 背景

`player/platform.ts` 只包了全屏。剪贴板、页面可见性、屏幕常亮仍然散在组件与工具函数里：`utils/videoShot.ts` 直接读 `navigator.clipboard` 与 `ClipboardItem`，`VideoCore.vue` 直接挂 `document` 的 `fullscreenchange`。接安卓 WebView 时这些点都要逐个改，等于没有统一入口。

## 目标与取舍

- 平台层按领域拆成 `fullscreen` / `clipboard` / `lifecycle` 三个文件，由 `platform/index.ts` 汇总成 `playerPlatform`，调用方仍只 import `@/player/platform`。
- 全屏 API 改成分组访问（`playerPlatform.fullscreen.isActive()`），并新增 `onChange()`：组件不再自己挂 `fullscreenchange`，订阅函数返回取消订阅函数。
- 剪贴板只保留 `writeImage()` 与 `isImageSupported()`：能力缺失时抛可读错误，提示文案仍由组件决定，壳层可整体替换实现。
- `lifecycle` 提供 `onHidden` / `onVisible` / `keepAwake`。后台暂停放在 `VideoCore`（一次播放器实例），回到前台不自动恢复，避免莫名出声。
- 屏幕常亮跟随 `isPlaying`，暂停、卸载、切后台都会释放；`keepAwake` 做成幂等开关，重复调用不重复申请，失败（省电模式、权限策略、页面不可见）一律静默。
- 刘海与手势条只用 CSS `env(safe-area-inset-*)`，普通浏览器取不到值时为 0，不改变现有布局；不引入 UA 判断或移动端专用分支。
- 本次没有做返回键与移动端 seek 手势：返回键在 Web 上等价于路由后退，需要与 `vue-router` 的 history 状态协同，`pushState` 会打乱滚动恢复；手势要先确定双击/横向拖动的交互语义。两者都留到接壳层时按同一入口补齐。

## 涉及文件

| 文件                                                       | 改动                                                                     |
| ---------------------------------------------------------- | ------------------------------------------------------------------------ |
| `web/src/player/platform.ts` → `platform/index.ts`         | 改为领域汇总入口，导出 `playerPlatform.{fullscreen,clipboard,lifecycle}` |
| `web/src/player/platform/fullscreen.ts`                    | 由原 `platform.ts` 迁入，新增 `onChange()`                               |
| `web/src/player/platform/clipboard.ts`                     | 新增：`isImageSupported()` / `writeImage()`                              |
| `web/src/player/platform/lifecycle.ts`                     | 新增：可见性订阅与 `keepAwake()` 唤醒锁                                  |
| `web/src/player/commands.ts`                               | 全屏调用改分组 API                                                       |
| `web/src/video/components/VideoCore.vue`                   | 全屏变化、后台暂停、常亮开关走平台层；关闭按钮让开刘海                   |
| `web/src/video/components/VideoPlayer.vue`                 | 结束时退出全屏改分组 API                                                 |
| `web/src/video/components/VideoTitle.vue`                  | 顶部安全区                                                               |
| `web/src/video/components/VideoController.vue`             | 底部安全区                                                               |
| `web/src/utils/videoShot.ts`                               | 剪贴板写入改走 `playerPlatform.clipboard`                                |
| `test/web/player-platform.test.ts`                         | 新增 20 条用例覆盖三个领域                                               |
| `web/AGENTS.md`、`docs/modules/web/player-architecture.md` | 平台层结构与未抽象项同步                                                 |

## 行为变化与兼容性

- 新增行为：播放中切到后台/锁屏自动暂停（原先会继续出声）；播放中保持屏幕常亮。
- 新增行为：全屏时标题、控制器、关闭按钮避开刘海与手势条。
- 全屏、截图、关闭、快捷键等既有流程不变；`playerPlatform` 的内部结构变了，但调用点已全部同步，且没有对外导出。
- 唤醒锁与剪贴板在能力缺失时静默降级，iOS Safari 等不支持容器全屏的环境仍是原来的表现。

## 验证

- `pnpm --filter web type-check` 通过。
- `pnpm exec vitest run`：64 个测试文件、604 条用例全部通过（新增 `test/web/player-platform.test.ts`）。
- `pnpm --filter web build` 通过（`@/player/platform` 的目录入口可被正常解析）。

## 关联文档

- `docs/modules/web/player-architecture.md`「平台层」「尚未抽象的部分」
- `web/AGENTS.md`「播放器现有架构」
