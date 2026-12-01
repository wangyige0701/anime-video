# 移动端壳层：底部标签栏、主区留白与头部自适应

- 日期：2026-12-01
- 模块：web
- 类型：功能

## 背景

移动端访问网页时页面仍是桌面布局等比缩小，三处直接不可用：

1. `Search.vue` 写死 `width: 450px`，而 `.header` 的左右两组是 `flex: 1`（basis 0）。375px 下搜索框独吞整行，`GlobalActions`、`SystemInfo` 被压成 0 宽，再被 `overflow: hidden` 吃掉——手机上头部只剩一个搜索框，刷新入口消失。
2. `App.vue` 的 `.main` 为浮动侧边栏预留 `padding-left: calc($menu-width + $main-padding)`，即 130px。375px 屏直接占掉 43%。
3. `views/index.vue` 的过滤栏是 `position: sticky; bottom: 5px`，按滚动视口定位，与底部固定元素天然冲突。

`stores/device.ts` 早就在输出 `mobile` / `desktop` 类名，但全项目没有一条 CSS 消费它，属于死代码。

## 目标与取舍

**导航形态选底部标签栏**，不是把侧边栏缩小或收进抽屉：窄屏下左侧浮动条会一直压住内容，抽屉还要额外处理遮罩与滚动锁定；底部通栏既符合手机习惯，也不和详情页的视频区域抢宽度。

**断点只在一个地方定义**：`utils/device.ts` 的 `MOBILE_BREAKPOINT = 768` 决定渲染哪套导航，`scss/token.scss` 的 `$mobile-width` 决定媒体查询。原来 store 用 `width < 768`、CSS 用 `max-width: 768px`，两者在 768px 这一个像素上语义相反，会出现「侧边栏和标签栏同时消失」。现在统一为「小于等于」，并由测试读取 SCSS 校验两个数值一致。

版面细节一律交给 CSS 媒体查询，不用 JS 类切换：`className` 在首帧之后才稳定，用它做布局会闪一下。`mobile` / `desktop` 类名保留（已有代码在用），只作为语义标记。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `web/src/utils/device.ts` | 新增断点常量与 `isMobileWidth()` | JS 与 CSS 的唯一定义来源 |
| `web/src/stores/device.ts` | 改用 `isMobileWidth()` | 与 `max-width: 768px` 语义对齐 |
| `web/src/scss/token.scss` | 新增 `$mobile-width`、`$tabbar-height`、`$mobile-padding` | 媒体查询与留白共用 |
| `web/src/components/sidebar/items.ts` | 新增，抽出导航项 | 两套导航共用一份入口 |
| `web/src/components/sidebar/TabBar.vue` | 新增底部标签栏 | 窄屏主导航 |
| `web/src/components/sidebar/Sidebar.vue` | 按 `isMobile` 分发 | 两套形态互斥 |
| `web/src/components/sidebar/Struct.vue` | 改用 `NAV_ITEMS` | 去掉重复定义 |
| `web/src/App.vue` | 窄屏主区留白归零 + 底部垫标签栏 + 头部 flex 调整 | 桌面留白等于拿走三分之一屏 |
| `web/src/components/common/Search.vue` | 加 `search-wrapper`，窄屏 `flex: 1`，输入框 `max-width: 100%` | 桌面保持 450px，窄屏吃掉剩余空间 |
| `web/src/components/common/GlobalActions.vue` | 窄屏图标化（`is-compact`），文案提到 `computed` | 带文字的按钮最少 120px，窄屏放不下 |
| `web/src/components/common/BackToTop.vue` | 窄屏上移 | 避让标签栏与过滤栏 |
| `web/src/views/index.vue` | 窄屏抬高 `--filter-bar-gap` | `sticky` 按滚动视口定位，不抬就贴在标签栏背后 |
| `test/web/device-breakpoint.test.ts` | 新增用例 | 守住 768 边界与 SCSS 常量同步 |

## 实现要点

- `Sidebar.vue` 用 `v-if` 切换而不是 `display: none`：两套都是 `position: fixed` 的独立层，留着不渲染的那套会平白多一层命中区域。
- 标签栏高度写成 `calc(#{$tabbar-height} + env(safe-area-inset-bottom))`，`padding-bottom` 同步取安全区，手势条区域不承担点击。`env()` 在未设置 `viewport-fit=cover` 时为 0，此时退化成 56px 固定高（补 `viewport-fit` 见后续记录）。
- 横屏手机可用高度小，`@media (max-height: 480px)` 去掉文字只留图标，把高度压回 48px。
- `GlobalActions` 的文案从模板里的三元表达式提到 `label` computed：图标态下文案只给 `aria-label` 用，不再参与渲染，三者（`label` / `tooltip` / `isDetail`）也不会各写一份三元。
- 首页过滤栏与回到顶部按钮的避让值都从 `$tabbar-height` 算，不写新的魔法数字。

## 行为变化与兼容性

- 桌面（> 768px）布局、留白、组件位置全部不变，仅 `Search` 的根节点多了一个 `search-wrapper` 类。
- 768px 及以下：无左侧浮动条，改为底部四项标签栏；头部为「刷新图标 + 搜索框（占满剩余宽度）」；`SystemInfo` 沿用原有的 `max-width: 1240px` 隐藏规则，窄屏本来就不显示。
- 主滚动区底部多出 `$tabbar-height + 安全区 + 12px` 的留白，最后一行内容不会被压在标签栏下。
- 切换窗口宽度时导航有最多 300ms 的延迟（store 的 resize 有节流），期间只显示其中一套，不会出现两套同时存在。

## 验证

- `pnpm --filter web type-check` 通过。
- `pnpm --filter web build-only` 通过（SCSS 媒体查询插值编译正常）。
- 仓库根 `pnpm exec vitest run`：75 文件 / 692 用例全部通过（新增 2 条）。
- `git diff --check` 无输出。
- **未做视觉验证**：本轮没有启动浏览器，375×812 与横屏 812×375 下的实际观感（标签栏高度、安全区、过滤栏位置）需要在真实设备或 DevTools 设备模式下确认。

## 关联文档

- `web/AGENTS.md`「移动端适配」
- `web/AGENTS.md`「样式与主题」「验证要求」
