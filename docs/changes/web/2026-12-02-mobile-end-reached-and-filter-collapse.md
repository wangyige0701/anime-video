# 移动端滚到底不加载的修复与筛选栏默认收起

## 现象

安卓壳（WebView，dpr 1.5）里首页把列表滚到最底，不再请求下一页：卡片数停在 40，
`status.over === false`、`status.loading === false`、`page === 1`，也就是回调根本没被调用。
同一份代码在桌面浏览器（dpr 1.0）里一切正常。

## 根因：`clientHeight` 取整后的 0.333px

真机实测（在 WebView 里直接读）：

| 值 | 数值 |
| --- | --- |
| `scrollTop`（已到底） | `11212.6669921875` |
| `clientHeight` | `1067` |
| `getBoundingClientRect().height` | `1067.3333740234375` |
| `scrollHeight` | `12280` |
| `scrollTop + clientHeight` | `12279.667` |

`clientHeight` 是取整值，而容器实际高度带小数（`1067.333`），浏览器允许的最大
`scrollTop` 也是小数。于是**滚到最底时 `scrollTop + clientHeight` 永远比 `scrollHeight`
少零点几像素**。

`el-scrollbar` 的 `end-reached` 用的是严格比较：

```js
bottom: !isGreaterThan(wrap.scrollHeight - props.distance, wrap.clientHeight + wrapScrollTop)
```

`distance` 默认 0，判据退化成 `scrollHeight <= clientHeight + scrollTop`，
12280 对 12279.667 恒为 false —— 在 dpr ≠ 1 的屏幕上一次都不会触发。
桌面 dpr = 1，高度是整数，两者正好相等，所以一直没暴露。

## 修复

不再依赖 `el-scrollbar` 的 `end-reached`，在 `App.vue` 的 `onScroll` 里按几何位置自己判断：

- `utils/scroll.ts` 新增 `scrollHeightGap(scrollHeight, scrollTop, clientHeight)`，
  语义是「离底部还剩多少像素」，可正可负；
- `App.vue` 用 `wrap.getBoundingClientRect().height`（精确值）而不是 `clientHeight`，
  剩余距离 ≤ `END_REACHED_DISTANCE = 32px` 即视为到底，32px 既是容差也是提前量；
- 用一个 `endReachedLatched` 锁：进入底部区域只发一次，离开底部区域才重置。
  加载完列表变高后 `atBottom` 自动变 false，用户继续下滑会再次触发，
  不会出现「停在底部反复微滑、一路把页翻完」。

没有给 `el-scrollbar` 传 `distance` 来绕：它在 `distance > 0` 时自己还有一套
「同方向只触发一次」的状态锁（`distanceScrollState`），只有反方向滚动才会解锁——
加载完继续往下滑反而再也不触发，比不用还糟。

## 同时改的：移动端筛选栏默认收起

一进首页就把整块标签面板铺开会吃掉小半屏（375 屏 265px），先看内容更合理。

- `collapsed` 初始值改为 `true`；
- 新增 `contentCollapsed = compact && collapsed`：`collapsed` 只对紧凑版面成立。
  若把收起态直接套到桌面，`.content` 会被 `v-show` 整个藏掉，PC 上就只剩两个分段控件。
- 收起态角标（生效中的筛选条数）改为只在收起时显示，展开时数字会压住箭头。

## 验证

- 真机（MuMu，WebView 900×1600 / dpr 1.5，`adb shell input swipe` 真实触摸）：
  收起态下单次下滑到底，卡片 40 → 80 → 103（全量），停在底部后不再重复请求；
- 桌面 1440×900（Edge + playwright-core）：栏仍 1250×62、46 个标签、无收起按钮、
  无 `is-collapsed`，滚到底照常 40 → 80；
- `vue-tsc`、`web build` 通过；全量 79 文件 / 723 用例通过
  （新增 `test/web/scroll-end.test.ts` 4 条，覆盖「真机 0.333 差值应落在容差内」）。

## 踩坑记录

调试时一度以为安卓 WebView 完全收不到触摸（`touchstart` 计数为 0、`scrollTop` 恒为 0），
实际是应用不在前台（模拟器多 display，焦点窗口为 null），`adb shell input` 注入的事件
根本没进页面。先 `am start -W` 确认前台、必要时给 `input` 加 `-d <displayId>` 再测。
