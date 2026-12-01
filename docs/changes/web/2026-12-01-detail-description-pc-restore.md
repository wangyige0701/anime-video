# 把移动端改动泄漏到桌面的两处收回，详情页简介回到信息列

## 背景

详情页的简介在「移动端重排」那一轮被移出了 `.info`，改成 `<DetailTop>` 之后的独立整行区块
（`max-width: 980px`）。这是**桌面也生效**的结构改动，不是媒体查询里的差异样式：

- 桌面原本是「海报 ｜（标题 + 元数据 + 简介）」，简介读起来是信息列里的一条竖排；
- 改完之后简介成了通栏，信息列底下空出一大块，元数据与简介断开。

同样的问题还有搜索框：`max-width: 100%` 被写在 `.search` 的基础规则里（不在
`@include device.mobile` 内），桌面也被套上。

## 改动

### 详情页简介：按版面决定挂在哪儿

不再用 CSS 位移去「拉宽」，而是两处 `v-if` 切换 DOM 位置：

```vue
<div class="info">
	<div class="title-row">…</div>
	<DetailMetadata />
	<!-- 桌面：简介留在信息列里，紧跟在标题与元数据下面 -->
	<DetailDescription v-if="!isMobile" … />
</div>

<!-- 窄屏：简介脱离「海报 + 信息」那一行，单独占满整行 -->
<DetailDescription v-if="isMobile" class="description-block" … />
```

`isMobile` 取自 `stores/device.ts`（与 `device.mobile`、`MOBILE_BREAKPOINT` 同源）。
`.top` 的 `margin-bottom` 回到 30px，`.description-block` 只剩窄屏用的 `margin-bottom`，
桌面那条 `max-width: 980px` 删除。

### 搜索框

`max-width: 100%` 挪进 `@include device.mobile`；`.search-wrapper` 回到 `display: block`
（桌面只是个定位壳，宽度仍由输入框自己的 450px 决定），窄屏才 `flex: 1 1 0`。

## 审计：还有哪些移动端改动漏到了桌面

只靠读 diff 不可靠，所以做了一次**基线对比测量**：

1. 基线取移动端改造开始前的提交 `58f201c~1`，用它临时覆盖 `web/src`（HMR 自动重载）；
2. 用 playwright-core（本机 Edge）在 1440×900 与 1080×900 两个宽度下，
   依次打开首页、详情页、设置、历史、收藏五页；
3. 对 32 组选择器（头部、搜索、侧栏、列表卡片、过滤栏、详情各块、设置字段等）
   逐一记录 24 个计算属性与元素矩形；
4. 恢复当前代码再跑一遍，逐元素比对。

修好上面两处之后，1440 与 1080 两个宽度、五个页面的比对结果都是 **no diff**
（元素矩形与 24 个计算属性全部一致）。

顺带确认这些改动本来就没有漏到桌面：

- 播放器控制栏精简（`compact = isMobile` 控制按钮显隐，`VideoControllerSpace` 的 `size` 默认仍是 20）；
- 触屏 tooltip 不注册（`useCoarsePointer()`，桌面恒为 false）；
- 过滤栏两行布局、标签面板、时间轴紧凑形态（全部在 `@include device.mobile` 或 `is-compact` 里）；
- 侧边栏与底部标签栏（`Sidebar.vue` 按 `isMobile` 分发，`NAV_ITEMS` 是同一份数据）。

## 验证

- 桌面 1080/1440：详情页简介回到信息列（1080 下 `l=450, w=420`），`.top` 高度与改动前一致；
- 移动端 375：简介仍是整行独立块（`l=24, w=327`），页面里只有一份实例；
- 搜索框：桌面 450×32 不变，窄屏 295×40 撑满；
- `vue-tsc`、`web build` 通过，全量 `vitest` 78 文件 / 719 用例通过。
