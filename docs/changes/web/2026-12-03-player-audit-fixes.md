# 复查上两轮改动：修掉四处真实缺陷

- 日期：2026-12-03
- 模块：web
- 类型：修复
- 涉及模块：web（播放器）、验证（回归测试）

## 背景

对 `577217a`（移动端进度预览 / 控制栏外观）与 `88a7bda`（桌面面板地址与日志入口）做了一轮复查。
只记录**确认能复现或能从代码路径直接判定**的问题，没有顺手重构。

## 排查结论：四处真问题

### 1. 桌面悬停被顺带加了一圈高亮（破坏性）

`bar-persistent` 并入 `&:hover, &.in-track` 共享组时，把 `bar-hover`（白圈 + 投影 + 跑道色）也一起塞了进去。
桌面端「鼠标扫过轨道」原本是纯白无光圈的滑块，改完会凭空出现高亮——正是「不要影响 PC」要避免的那类副作用。

修法：共享组只保留 `bar-active`；`bar-hover` 只给 `bar-persistent`。实测计算样式：

- hover 轨道 → `box-shadow: none`、`background: rgb(255,255,255)`（与改动前一致）
- hover 滑块 / 拖动中 / 触屏常驻 → `0 0 0 4px rgba(255,255,255,.18)` + 跑道色

### 2. 浮层淡出时图片先消失

`hide()` 里调了 `reset()`，`previewSrc` 立刻清空，而盒子还要 160ms 才淡完 → 看上去像闪一下。
改成淡出期间保留最后一帧，**下一次**显示时才 `reset()`（顺带把上一轮的图挡在门外）。

### 3. 带触屏的笔记本（`hover` 可用）丢了手势提示

浮层原来按 `isTouch` 挂载，而遮罩手势只认 `touchstart`：Windows 触屏本有鼠标 → `(hover: none)` 为 false →
用手指横滑画面时既没有浮层（未挂载），`seek-tip` 又已被删除，等于完全没有反馈。
挂载条件改成 `!narrowViewport`：纯鼠标环境永远不会写 `seekPreviewTime`，不会多显示任何东西。

### 4. 两处注释与实现不符

`VideoTimeline` 里「预览图直接由时间轴自己请求，无需向上转发」「遮罩横向拖动时 `seekPreviewTime` 有值」——
触屏已经把请求交给 `VideoSeekPreview`、拖滑块也会写该值，注释按现状重写。

## 补的回归测试

`web/test/timeline-preview.test.ts`（3 例）：

1. 请求期间时间滑出当前分片 → 落地后 `previewLoading` 必须是 false（**把旧逻辑注回去会失败**，已验证）；
2. 时间仍在同一分片内 → 复用已有图片，不再请求；
3. 请求失败 → 清空图片且不留加载态。

## 未改动的可疑点（判定为不需要修）

- `RuntimeConfig` 只在启动时预取一次：改端口要重开桌面端。老代码的 `web_url` 也是同样语义，文档已写明，不算回归。
- 接口服务的日志入口指向 `logs/app`（`http` / `hls` 在兄弟目录）：与 `desktop/AGENTS.md` 的组件约定一致，属于设计选择，不做猜测性改动。
- 托盘面板「打开日志后是否要主动 `close()`」：现有失焦检查（窗口失活即关）已经覆盖，无需照抄 `open_web` 的写法。

## 验证

- `pnpm --filter web type-check`、`pnpm --filter web build`、`pnpm exec vitest run`（**84 文件 / 773 用例**）通过。
- Edge + playwright-core 复跑边界场景：全屏拖到 90%（`21:36` + 预览图，松手 1.2s 消失，二次拖拽正常）、
  800px 窄窗口桌面（tooltip 有图、无浮层节点）、393 竖屏（浮层与 tooltip 都为 0）、全屏选集抽屉（320×375，8 集，选中后关闭）。
- 桌面滑块三种状态的计算样式对比见第 1 条。

## 关联文档

- `web/AGENTS.md`：`VideoCore`、`VideoTimeline`、「播放器预览图实现」三处
