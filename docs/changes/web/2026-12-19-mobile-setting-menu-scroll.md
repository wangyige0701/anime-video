# 移动端设置页顶部标签横向滚动并居中选中项

- 日期：2026-12-19
- 模块：web
- 类型：功能

## 背景

设置页窄屏时分组菜单原来只是改成横向排列，分组项仍允许换行、不固定高度；分组较多或菜单放不下时，标签会折成两行，选中项也可能落在可视区外，看不出当前在哪个分组、还有哪些分组可切。

## 目标与取舍

- 窄屏 `.setting-menu` 固定单行横向滚动，不展示原生滚动条；`menu-group` / `menu-item` 均 `flex: 0 0 auto`，标签文字 `white-space: nowrap`，分组标题在窄屏隐藏。
- 选中项尽量滚到可达范围中间：计算激活项中心相对菜单内容的位置，减去菜单宽度一半，再夹到 `[0, scrollWidth - clientWidth]`；靠近两端时自然贴边而非强行居中。
- 进入页面用 `auto` 直接定位（避免首帧从 0 平滑滚过去），切换分组用 `smooth`，系统开启 `prefers-reduced-motion` 时退化为 `auto`。
- 桌面竖排菜单不参与：`scrollWidth - clientWidth <= 0` 直接返回，不写 `scrollLeft`。
- 监听范围只覆盖真正会改变选中项或宽度的来源：`onMounted` + `nextTick`、`watch([route.name, visibleMenuKey])`、`useResizeObserver(menuRef)`；不额外监听全局 `resize`（`useResizeObserver` 已足够，旋转屏幕/跨断点也覆盖）。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `web/src/views/setting.vue` | 模板给 `<nav>` 加 `ref="menuRef"`；新增 `scrollActiveIntoCenter()`、`visibleMenuKey`、`onMounted`/切换监听/`useResizeObserver`；窄屏样式改为单行横向滚动 | 标签单行可达、选中项自动居中 |
| `web/AGENTS.md` | 设置页章节同步窄屏横向滚动与居中规则 | 长期约定 |

## 实现要点

- 激活项选择器为 `.menu-item.router-link-active`（子路由激活同样带 `router-link-active`，不需要另一个选中状态）。
- `activeCenter` 用 `getBoundingClientRect()` 差值加重建前的 `scrollLeft` 得到内容坐标，避免滚动后重复叠加偏移；目标与当前 `scrollLeft` 相差不足 1px 时跳过，防止 `ResizeObserver` 回调引起无意义的 `scrollTo`。
- `watch` 使用 `flush: 'post'` 再 `nextTick`，等 DOM 的激活类更新后再量位置；权限/壳环境显隐分组通过 `visibleMenuKey` 触发重新对齐。
- 滚动容器保留 `overscroll-behavior-x: contain` 与 `-webkit-overflow-scrolling: touch`，隐藏滚动条沿用项目局部横滚做法（`scrollbar-width: none` + `::-webkit-scrollbar`）。

## 行为变化与兼容性

- 真实手机 UA 下可见的通用分组只有 3 项（外观/播放器/图片，管理分组按既有 `usePcOnly()` 规则不展示），364px 内不产生溢出，行为与原来一致；在分组更多（电脑 UA 缩窄窗口/壳环境放开）时横向滚动与居中生效。
- 桌面竖排菜单位置与样式不变。

## 验证

- `pnpm --filter web type-check` 通过；`node scripts/check-vue-tags.mjs` 通过。
- Edge + playwright-core 实测（390×844，mock `/pair/status` 为可管理）：
  - 电脑 UA（`isHandheld=false`，8 个分组，菜单 `scrollWidth 724 / clientWidth 364 / maxScroll 360`）：直接打开 `/setting/ai` 后激活项中心偏差 `-1px`、`scrollLeft 296`；点头部末项后 `scrollLeft 360`（贴右且完整可见）；点中间项后偏差 `-1px`、`scrollLeft 204`；切到 1280 宽为竖排（`flexDirection: column`、`maxScroll 0`、分组标题显示），切回 390 仍对齐末项；控制台无告警/错误。
  - 手机 UA（3 个可见项）窄屏单行、无溢出，切桌面再切回表现正常。
- 仅交互/样式改动，无新增自动化用例。

## 关联文档

- `web/AGENTS.md`（设置页）
- `docs/changes/web/2026-12-19-mobile-setting-menu-scroll.md`
