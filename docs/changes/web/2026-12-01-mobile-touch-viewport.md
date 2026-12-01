# 触屏语义与移动端视口

- 日期：2026-12-01
- 模块：web
- 类型：修复

## 背景

前三批把布局改到窄屏可用后，交互层面还剩四类问题，它们都不是「不好看」而是「用不了」：

1. **选集 / 字幕面板在手机上打不开**：两个 `el-popover` 用 Element Plus 默认的 `trigger="hover"`，触屏不产生 hover。
2. **靠 hover 才露出的操作入口永远不可见**：`DetailImage` 的图片排序按钮、`DetailSeason` 的集数标记（TV / 特别篇）、`DetailStatus` 的删除按钮都是 `opacity: 0` + `:hover` 点亮。`opacity: 0` 的元素仍占着命中区，用户既看不见也猜不到那里能点。
3. **`env(safe-area-inset-*)` 恒为 0**：`index.html` 的 viewport 没有 `viewport-fit=cover`，前三批写进播放器与标签栏的安全区实际上一直没生效。
4. **点击有灰块、软键盘顶飞页面**：没有全局关 `-webkit-tap-highlight-color`；viewport 没有 `interactive-widget`，Android 上软键盘弹出会把固定头部与整页一起顶走，搜索框被推出视口。

## 目标与取舍

**触屏判定用 `(hover: none)` 而不是宽度**。前三批用的是 `isMobile`（宽度 ≤ 768），但横屏手机宽 812 同样没有鼠标——按宽度会把横屏全屏判成桌面，选集面板照样打不开。悬停能力与视口宽度是两件不同的事，必须分开判断。

**判定做成模块级单例**（`utils/pointer.ts`）：`matchMedia` 的结果与视口无关，监听器只需要注册一次；每个组件各建一份既浪费也有卸载漏摘的风险。

**safe-area 用 `env()` 兜底值 0**：桌面浏览器里这些变量不存在，`env(safe-area-inset-top, 0px)` 退化为 0，不写兜底会让整条 `calc()` 失效。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `web/index.html` | viewport 加 `viewport-fit=cover`、`interactive-widget=resizes-content` | 安全区生效 + 软键盘不顶飞页面 |
| `web/src/assets/main.scss` | 全局 `-webkit-tap-highlight-color: transparent`、`-webkit-text-size-adjust: 100%` | 去掉点击灰块、禁止横竖屏字号放大 |
| `web/src/utils/pointer.ts` | 新增 `useCoarsePointer()` | 触屏判定的唯一来源 |
| `web/src/video/components/VideoEpisodes.vue` | popover 触发方式按指针能力切换 | 触屏打不开选集 |
| `web/src/video/components/VideoSubtitle.vue` | 同上 | 触屏打不开字幕 |
| `web/src/video/components/VideoControllerSpace.vue` | 触屏不注册 tooltip | 点击后浮层闪一下不走，且文案是快捷键提示 |
| `web/src/components/detail/DetailImage.vue` | `@media (hover: none)` 排序按钮常显并放大到 28px | 否则入口不可见 |
| `web/src/components/detail/DetailSeason.vue` | `@media (hover: none)` 集数标记常显 | 同上 |
| `web/src/components/detail/DetailStatus.vue` | `@media (hover: none)` 删除按钮常显 | 否则状态删不掉 |
| `web/src/App.vue` | 窄屏头部让开 `safe-area-inset-top/left/right`，滚动区顶部补偿 | 固定头部不跟随容器，刘海屏会盖住内容 |
| `test/web/pointer.test.ts` | 新增用例 | 守住三种环境下的判定 |
| `web/AGENTS.md` | 「移动端适配」补触控与视口规则 | 记录判定口径 |

## 实现要点

- `useCoarsePointer()` 在无 `window` 或 `matchMedia` 时返回 `false`（按鼠标处理），因此可以安全地在模块顶层初始化；`change` 事件里同步 `ref`，接外接鼠标的平板切换后会跟上。
- 弹层写 `:trigger="popoverTrigger"`，`popoverTrigger` 是 `computed`，模板里不出现三元判断。
- tooltip 的禁用条件并入 `VideoControllerSpace` 的 `tooltipDisabled`，与原有的 `disabled`（拖拽中）合并成一个判断，模板表达式不再变长。
- 头部安全区：`position: fixed` 的元素不跟随父容器内边距，只能自己 `top: env(...)`，同时把 `height` 与滚动容器的 `padding-top` 一起补上，否则内容会被顶出来的那一条挡住。
- 三个 `@media (hover: none)` 都放在各自组件内、紧贴原有 `:hover` 规则，方便对照；没有抽公共 mixin，因为三处的选择器结构完全不同。

## 行为变化与兼容性

- 桌面鼠标环境：什么都不会变（`(hover: none)` 不匹配，tooltip 照常注册，popover 仍悬停打开）。
- 触屏环境：选集 / 字幕改为点击打开；控制栏不再有 tooltip；三处隐藏按钮常显；底部标签栏与播放器安全区开始真正生效（此前一直是 0）。
- 触屏上 `DetailImage` 的排序按钮放大到 28px，仍是 44px 以下——海报只有 104px 宽，再大会盖住封面，属于已知取舍。
- 长按选字行为未改：全局只关了点按高亮，没有动 `user-select`。

## 验证

- `pnpm --filter web type-check` 通过。
- `pnpm --filter web build-only` 通过。
- 仓库根 `pnpm exec vitest run`：75 文件 / 695 用例全部通过（新增 3 条触屏判定用例）。
- **未做真机验证**：`env(safe-area-inset-*)` 的真实取值、软键盘弹出后的布局、`(hover: none)` 在安卓 WebView 中的取值，都需要在有刘海的设备或 DevTools 设备模式下确认。DevTools 的「模拟触屏」会改变 `(hover: none)` 结果，可以用来初步验证弹层触发方式。

## 关联文档

- `web/AGENTS.md`「移动端适配」
- `docs/changes/web/2026-12-01-mobile-shell.md`
- `docs/changes/web/2026-12-01-mobile-player.md`
