# 快捷键：Esc 只退出全屏，关闭改为 Ctrl+Esc

- 日期：2026-11-30
- 模块：web
- 类型：修复
- 涉及模块：web

## 背景

上一版把 `Esc` 绑成「关闭播放器」，误按就直接退出播放，风险太高；同时 `Esc` 作为全屏退出的通用习惯被占用。`F` 仍然是全屏切换键，进入和退出都能用，不能因为新增 `Esc` 而失去退出能力。

## 目标与取舍

- `F`（`ToggleFullscreen`）保持不变：全屏时退出、非全屏时进入。
- 新增 `ExitFullscreen` 动作，只退出全屏，绑定 `Esc`；非全屏时按下不做任何事。不复用 `ToggleFullscreen`，否则非全屏按 `Esc` 会误进全屏。
- `Close` 改为 `Ctrl+Esc`，单独 `Esc` 不再关闭播放器；关闭入口仍以右上角按钮为主。
- `keyboard/trigger.ts` 从「一个 code 一个绑定」改为「一个 code 一组绑定」，按修饰键完全匹配后取第一条，`Esc` 与 `Ctrl+Esc` 才能共存。

## 涉及文件

| 文件                                       | 改动                                                                        |
| ------------------------------------------ | --------------------------------------------------------------------------- |
| `web/src/keyboard/action.ts`               | 新增 `ExitFullscreen`；补 `onScopeDispose` 显式导入（脱离自动导入也能测试） |
| `web/src/keyboard/config.ts`               | `Close` 加 `ctrl`；新增 `ExitFullscreen → Esc`                              |
| `web/src/keyboard/trigger.ts`              | code 映射改为绑定数组，抽取 `matchModifiers()`                              |
| `web/src/keyboard/info.ts`                 | 文案拼接支持修饰键，多绑定用 `/` 连接                                       |
| `web/src/player/commands.ts`               | 新增 `exitFullscreen()`，仅在全屏时退出                                     |
| `web/src/video/hooks/usePlayerKeyboard.ts` | 注册 `ExitFullscreen`                                                       |
| `web/test/keyboard/{info,trigger}.test.ts` | 覆盖组合键文案、`Esc`/`Ctrl+Esc` 分发与未绑定按键                           |

## 行为变化与兼容性

- `F`：进入/退出全屏，行为与之前一致。
- `Esc`：全屏时退出全屏；非全屏时不响应。
- `Ctrl+Esc`：关闭播放器（先退出全屏再关闭，与关闭按钮一致）。
- 其余按键不变。

## 验证

- `pnpm --filter web type-check` 通过。
- `pnpm exec vitest run web/test/keyboard`：11 条用例通过（含 `Esc` 与 `Ctrl+Esc` 互不干扰、未绑定按键不拦截默认行为）。
- 手工验证项（未启动本地服务）：全屏下按 `Esc` 退出、按 `F` 退出、`Ctrl+Esc` 关闭播放器、非全屏按 `Esc` 无反应。

## 关联文档

- `web/AGENTS.md`「快捷键方案」
- `docs/changes/web/2026-11-30-player-commands.md`（上一版把 `Esc` 用于关闭）
