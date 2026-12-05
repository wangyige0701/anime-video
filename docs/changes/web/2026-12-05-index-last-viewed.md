# 首页列表：已收藏常显、最近浏览记录时机与定位提示

## 1. 已收藏的卡片常显星标

**现象**：收藏按钮只在卡片悬停时出现，不管是已收藏还是未收藏。用户扫一眼列表分不出哪些作品已经收藏过。

**改法**（`web/src/components/index/SeriesCard.vue`）：`.card-action.is-active` 直接 `opacity: 1`，与悬停无关。未收藏的按钮保持原样——悬停才出现，列表不会被一排空星标填满。

## 2. 「最近浏览」改在真正开始播放时记录

**现象**：只要点进详情页就写历史，首页立刻出现「最近浏览」标注。打开详情页只是看看信息，看过两行简介就算「看过」，历史页也会被这些假浏览塞满。

**根因**：`views/[seriesId]/[name].vue` 的 `onMounted` 调 `library.markViewed()`；而播放器自己的「最近观看」（`series_state` 的 `lastSeasonId` / `lastEpisodeId`、全局 `lastSeriesId`）是在 `player.setVideo()` → `session.markPlayed()` 里写的。两套记录时机不同，也就会互相矛盾：历史有记录、系列内却还停在上次那集。

**改法**：删掉详情页的调用，改到 `components/detail/VideoBox.vue` 的 `setVideo()`——所有播放入口（点集、上一集/下一集、连播、播放器内选集）都经过它：

- 系列 / 季 / 集三级仍由 `session.markPlayed()` 写进 `series_state`；
- 历史顺序由 `library.markViewed()` 在同一次调用里补。

`markViewed()` 内部先 `await initialize()`：否则首屏还在读盘时点播放，那次初始化会用磁盘上的旧列表覆盖刚插入的记录。

## 3. 首页「继续上次观看」定位

**行为**：进入首页时若有历史，弹一个 `ElNotification`：「继续上次观看 / <作品名> / 定位」，10 秒不操作自动消失；点「定位」滚到那张卡片。同一部作品在一次会话里只提示一次（首页被 keep-alive 缓存，来回切页不该反复弹）。

**分页**：列表是 40 条一页往后追加的，目标可能在第二页甚至更后。`IndexList` 对外暴露 `locateSeries()`：先一页页补到目标出现，再滚过去；被当前筛选条件排除时返回 `false`，首页给一句轻提示。定位前先等正在进行的加载落地，避免翻页让先前请求作废、把已加载数据清空。

**不与用户抢滚动**：

- 翻页阶段：`wheel` / `touchstart` / `touchmove` / `pointerdown` / `keydown` 任一出现就中止，不再继续拉数据；
- 滚动阶段：自己用 rAF 逐帧写 `scrollTop`，而不是 `scrollTo({ behavior: 'smooth' })`——后者启动后无法可靠取消；逐帧写就能在任意一帧停下，把控制权交还用户。

**样式**（`web/src/assets/elements/notification.scss`）：ElNotification 挂到 body，默认是白底近黑字，在深色界面里是一块白砖，所以补了全局主题覆写（`d-5` 底、`l-3` 描边、`l-9`/`l-8` 文字）。窄屏下宽度收到 `100vw - 24px`、`top` 让到顶栏下方（内联 top 只能 `!important` 覆盖）。

## 验证

- Edge + playwright-core（1440×900，pageSize 临时改 8 制造多页）：
    - 收藏按钮：已收藏卡 `opacity=1`，未收藏卡 `opacity=0`；
    - 进详情页不播放 → 历史表 0 行；点第一集播放 → `history_state` 出现该系列一行；
    - 通知出现在右上（330px 宽、深色底、按钮完整），点定位后卡片数 8 → 16（翻页）、目标居中（`centerOffset=0`）、带「最近浏览」标注、通知关闭；
    - 滚动途中派发 `wheel`：`scrollTop` 停在 310 不再变化（目标位置 1674），确认脚本让出控制权。
- 移动端 390×844：通知 `x=12 / y=56 / w=366`，顶栏底边 48，无横向溢出。
- `vue-tsc`、813 个用例、`check-vue-tags` 通过。
