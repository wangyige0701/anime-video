# 触屏控制栏：选集按钮回归文字入口，滑块直接复用展开态

- 日期：2026-12-03
- 模块：web
- 类型：修复
- 涉及模块：web（播放器控制栏）

## 背景

三处触屏相关的视觉问题，本质都是「触屏分支另起了一套样式」：

1. 触屏全屏的选集入口换成了 `<button>` 用来开抽屉，但 `.episodes-title` 的 mixin 只定义了字号、内边距和 hover 底色，
   没有清掉浏览器给按钮的默认底色与边框——于是控制栏里出现一块浅色方块，和旁边的图标按钮、字幕入口完全不是一套。
2. 触屏上滑块常驻（`bar-persistent`）时只加了 `bar-active`（把 24×12 缩成 24×6 显示出来），轨道没有加粗、
   滑块也没有悬停高亮，看起来是一条细轨道上顶着一个比轨道粗的异物。
3. 横屏全屏宽度超过窄屏断点，走的是桌面的 `1rem` 留白，手机上这一整条空白正好压在画面上。

## 目标与取舍

- 选集：**不改元素、不加新样式**。`video-controller-reference` 补上 `appearance: none`、透明底、无边框、`font: inherit`，
  按钮与 span 共用同一套外观；抽屉仍由 `v-model` 打开，交互不变。
- 滑块：把「展开态」抽成同一个选择器组 `&:hover, &.in-track, &.bar-persistent`（轨道 `scaleY(2)`、`line` 圆角、滑块 `bar-active`）；
  只有 `bar-persistent` 额外叠 `bar-hover`（高亮 + 白圈 + 投影），删除原来那条只给 `bar-active` 的 `&.bar-persistent .bar`。
  桌面悬停刻意保持原样：鼠标扫过轨道时滑块仍是纯白无光圈，高亮只在指针压到滑块本体（或拖动中）出现——把 `bar-hover`
  一起塞进共享组会让桌面凭空多出一圈高亮，属于对 PC 的破坏性改动。
- 高度：新增 `device.coarse-pointer`（`(hover: none)`，横屏也命中）只收纵向留白：容器 `padding-top: 0.25rem`、
  `.video-menus` 上下 `6px`。横向不动——竖屏仍有自己的 `$mobile-padding`。

## 涉及文件

| 文件                                           | 改动                                                     |
| ---------------------------------------------- | -------------------------------------------------------- |
| `web/src/video/common.scss`                    | `video-controller-reference` 增加 UA 样式重置            |
| `web/src/video/components/VideoTimeline.vue`   | `bar-persistent` 并入展开态选择器组，删除单独规则        |
| `web/src/video/components/VideoController.vue` | 新增 `device.coarse-pointer` 纵向收紧规则                |
| `web/AGENTS.md`                                | 记录「触屏没有单独一套滑块样式」「文字入口必须走 mixin」 |

## 行为变化与兼容性

- 触屏全屏的「选集」变成纯文字，与「字幕」「倍速」一致；仍可点击打开右侧抽屉。
- 触屏滑块常态即是展开态（轨道 8px、滑块带高亮与投影）；桌面行为完全不变（仍靠 hover 展开）。
- 横屏全屏控制栏高度 84px → 56px；竖屏只减 2px 左右（原本已收紧）。
- 桌面鼠标端的 tooltip、hover、拖拽逻辑未改。

## 验证

- `pnpm --filter web type-check`、`pnpm --filter web build`、`pnpm exec vitest run`（83 文件 / 770 用例）通过。
- Edge + playwright-core 模拟触屏（812×375，`requestFullscreen` 后横屏）：`.track` 计算样式为 `matrix(1,0,0,2,0,0)`、
  滑块 `opacity: 1` 且带 `0 0 0 4px rgba(255,255,255,.18)` 投影；控制栏高度 56px；选集按钮 `background: rgba(0,0,0,0)`、
  `appearance: none`、`border: 0`。

## 关联文档

- `web/AGENTS.md`「播放器控制栏」一节
