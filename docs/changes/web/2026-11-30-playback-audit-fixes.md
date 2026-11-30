# 播放器链路自查修复：长按重复触发、安全区被覆盖、隐藏前不冲刷

- 日期：2026-11-30
- 模块：web
- 类型：修复
- 涉及模块：web

## 背景

平台层批次完成后做了一次覆盖本轮全部改动的自查，发现三处逻辑缺陷，都不是崩溃型问题，但会在真实使用里表现成「怪行为」或数据丢失：

1. **长按快捷键反复触发**：`triggerKeyboardEvent` 按 `code` 命中后直接执行，没有判断 `KeyboardEvent.repeat`。按住 `Space` 会按系统重复速率反复切换播放/暂停；按住 `F` 会连续请求进入/退出全屏，全屏状态在两个异步请求之间来回抖动。
2. **标题安全区被紧凑模式覆盖**：`VideoTitle` 的 `.system` 修饰类（有系统信息时生效，桌面端常态）把 `padding-top` 硬编码成 `5px`，覆盖了平台层批次新加的 `calc(1rem + env(safe-area-inset-top))`，全屏时标题仍会被刘海压住。
3. **隐藏/卸载前不冲刷存储**：写入按表防抖合并（settings 100ms / series·season 200ms / episode 500ms），`StorageTable.flush()` 只有内部定时器和 `dispose()` 会调，而 `dispose()` 在生产链路里从不执行。切后台或关闭页面时防抖窗口内的进度会丢——安卓 WebView 进后台后进程可能被直接回收，这个窗口是真实存在的。

## 修复方式

- `KeyboardInfo` 新增 `repeat?: boolean`，默认 `false`；`trigger.ts` 在 `e.repeat` 且绑定未声明 `repeat` 时直接返回。`ArrowLeft/Right/Up/Down`（快退、快进、音量）显式声明 `repeat: true`，保留长按连续触发。开关类动作（播放、倍速、连播、截图、全屏、关闭）一律只响应首次按下。
- `.system` 的紧凑间距改为 `calc(5px + env(safe-area-inset-top, 0px))`，与基础间距共用同一套安全区规则。
- `StorageDatabase` 新增 `flush()`（遍历所有表）；`@/storage` 新增 `flushStorage()`，数据库尚未打开时直接返回，不在退出路径上反向创建数据库；`main.ts` 在 `visibilitychange`（隐藏时）与 `pagehide` 各补一次冲刷。

## 涉及文件

| 文件                                      | 改动                                  |
| ----------------------------------------- | ------------------------------------- |
| `web/src/keyboard/types.d.ts`             | 绑定项新增 `repeat` 字段              |
| `web/src/keyboard/trigger.ts`             | 丢弃未声明 `repeat` 的按键重复事件    |
| `web/src/keyboard/config.ts`              | 四个方向键声明 `repeat: true`         |
| `web/src/video/components/VideoTitle.vue` | `.system` 间距叠加安全区              |
| `web/src/storage/database.ts`             | 新增 `StorageDatabase.flush()`        |
| `web/src/storage/index.ts`                | 新增 `flushStorage()`                 |
| `web/src/main.ts`                         | 隐藏与卸载前冲刷存储                  |
| `web/test/keyboard/trigger.test.ts`       | 新增 2 条用例（长按开关、长按方向键） |
| `test/web/storage-local.test.ts`          | 新增 1 条用例（一次冲刷所有表）       |

## 行为变化与兼容性

- 长按 `Space` / `F` / `R` / `A` / `S` 只触发一次；短按行为不变。方向键长按行为不变。
- 全屏标题的间距在无安全区的环境仍然是 `1rem`（`.system` 仍是 `5px`），只有存在刘海时才增加。
- 冲刷是补充动作：正常防抖路径不变，`flush()` 只提前落盘，不改变写入顺序与内容。
- 数据库未打开时 `flushStorage()` 不产生副作用，首屏未使用存储的场景不会因为退出而被强制初始化。

## 验证

- `pnpm --filter web type-check` 通过。
- `pnpm exec vitest run`：64 个测试文件、607 条用例全部通过（新增 3 条）。

## 关联文档

- `docs/changes/web/2026-11-30-player-platform.md`（同批次平台层改动）
