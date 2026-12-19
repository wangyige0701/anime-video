# 首页移动端首次加载条数降为 12（桌面保持 40）

- 日期：2026-12-19
- 模块：web
- 类型：优化

## 背景

首页原固定每页 40 条，移动端两列网格一屏就会同时挂载大量卡片、海报与图片压缩任务。用户要求移动端首页「不需要加载太多」，但限制只针对**首次加载时的设备判断**：列表一旦加载好就不再响应设备尺寸变化重载（安卓壳页面也不会持续变化尺寸）。

## 目标与取舍

- 首次进入首页时按设备形态取每页条数：桌面 40、移动端 12。
- 只在 `views/index.vue` 的 setup 阶段判断一次，写成非响应式常量传给 `IndexList`；不升级成 `computed`，也不监听设备尺寸变化重新加载。
- `IndexList.vue` 删除原先「`props.pageSize` 变化就整表 `reload()`」的 watch：已加载好的数据不因外部 prop 变化重取（搜索页固定 40，也不依赖该 watch）。
- 触底翻页仍在原已加载页数上继续追加页：移动端首次 12 条、下一页累计 24 条；桌面首次 40 条、下一页累计 60 条。
- `locateSeries()` 的防呆上限原写死 30 页：移动端每页变小后 30 页覆盖量不够，改为按约 1200 条换算 `Math.max(30, Math.ceil(1200 / pageSize))`，仍保留 30 页下限。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `web/src/views/index.vue` | 新增 `DESKTOP_PAGE_SIZE = 40` / `MOBILE_PAGE_SIZE = 12`，setup 时按 `deviceStore.isMobile` 取一次 `pageSize` 并传给 `IndexList` | 移动端首次只挂载 12 张卡片 |
| `web/src/components/index/IndexList.vue` | 删除 `watch(() => props.pageSize, reload)`；补充 prop 注释；`locateSeries()` 上限按 `pageSize` 换算 | 不在加载后响应尺寸/prop 变化重载；定位翻页覆盖量按每页条数计算 |
| `web/AGENTS.md` | 分页章节记录「仅首次设备判断、不随尺寸重载」与防呆上限算法 | 长期约定 |

## 实现要点

- `deviceStore.isMobile` 来自 `useMobileWidth()` 的媒体查询初始值，在首个 setup 时已是同步可读的布尔值，因此常量取值不需要异步或监听。
- `IndexList` 内部仍按 `props.pageSize` 计算 `buildEntryPage()` 与 `locateSeries()` 的页大小，只是不再把它的变化当成重新加载信号。

## 行为变化与兼容性

- 移动端首次进入首页显示 12 条，向下滚动触底加载到 24 条，之后按 12 条一页继续累计；桌面保持 40 条一页。
- 窗口在加载后被拉宽/缩窄（或设备旋转）不会清空或重取已加载列表，卡片数量与已翻页数保持原样；后续翻页仍沿用进入时的每页条数。
- 搜索页不受影响（仍固定 40 条一页）。

## 验证

- `pnpm --filter web type-check` 通过；`node scripts/check-vue-tags.mjs` 通过；`git diff --check` 通过。
- Edge + playwright-core 实测（mock 60 部系列）：
  - 移动端 390×844（Android UA）首次卡片 `12`；把视口切到 1280×900 再等 600ms，卡片仍为 `12`（没有按桌面 40 重载）；切回 390×844 滚到底后卡片 `24`。
  - 桌面 1440×900 首次卡片 `40`，滚到底后 `60`；控制台无告警/错误。
- 仅一次性阈值与交互改动，未新增纯逻辑单测；定位防呆上限通过类型与代码检查核对。

## 关联文档

- `web/AGENTS.md`（分页、搜索与本地查询）
